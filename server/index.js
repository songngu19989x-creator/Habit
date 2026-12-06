import "dotenv/config";
import { randomBytes, randomUUID, scryptSync, timingSafeEqual, createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import express from "express";
import { db, newId, databasePath } from "./db.js";
import { dateInTimezone, isValidDate, isValidTimezone, shiftDate } from "./dates.js";
import { emailDeliveryConfigured, emailVerificationRequired, sendAuthEmail } from "./mailer.js";

const app = express();
const port = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === "production";
const sessionDays = Math.min(Math.max(Number(process.env.SESSION_DAYS || 14), 1), 90);
const sessionCookie = "habit_session";
const cookieOptions = {
  httpOnly: true,
  sameSite: "lax",
  secure: isProduction,
  path: "/",
};

app.disable("x-powered-by");
app.use((_, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });
  next();
});
app.use(express.json({ limit: "32kb" }));
app.use((req, res, next) => {
  if (req.body === undefined) req.body = {};
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
    return jsonError(res, 400, "Nội dung yêu cầu không hợp lệ.", "INVALID_BODY");
  }
  next();
});

const hash = (value) => createHash("sha256").update(value).digest("hex");
const jsonError = (res, status, message, code) => res.status(status).json({ error: message, code });
const userById = db.prepare(`
  SELECT users.id, users.email, users.email_verified, profiles.display_name, profiles.timezone
  FROM users JOIN profiles ON profiles.id = users.id
  WHERE users.id = ?
`);
const safeUser = (row) => ({
  id: row.id,
  email: row.email,
  displayName: row.display_name,
  timezone: row.timezone,
});
const validEmail = (email) =>
  typeof email === "string" &&
  email.length <= 254 &&
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
const validPassword = (password) =>
  typeof password === "string" &&
  password.length >= 10 &&
  password.length <= 128 &&
  /[A-Za-z]/.test(password) &&
  /\d/.test(password);
const passwordHash = (password) => {
  const salt = randomBytes(16);
  const key = scryptSync(password, salt, 64);
  return `${salt.toString("hex")}:${key.toString("hex")}`;
};
const passwordMatches = (password, stored) => {
  const [saltHex, keyHex] = stored.split(":");
  const expected = Buffer.from(keyHex, "hex");
  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
};
const expiresIn = (days) => new Date(Date.now() + days * 86_400_000).toISOString();
const publicBaseUrl = (process.env.APP_BASE_URL || "http://localhost:3000").replace(/\/+$/, "");

function currentSession(req) {
  const token = req.cookies?.[sessionCookie];
  if (!token) return null;
  const session = db.prepare(`
    SELECT sessions.token_hash, sessions.csrf_hash, sessions.user_id, sessions.expires_at,
           users.id,
           users.email, users.email_verified, profiles.display_name, profiles.timezone
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    JOIN profiles ON profiles.id = users.id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(hash(token), new Date().toISOString());
  return session || null;
}

app.use((req, _res, next) => {
  const cookieHeader = req.headers.cookie || "";
  req.cookies = Object.fromEntries(
    cookieHeader.split(";").map((part) => {
      const separator = part.indexOf("=");
      if (separator < 0) return ["", ""];
      const name = part.slice(0, separator).trim();
      const value = part.slice(separator + 1).trim();
      try {
        return [name, decodeURIComponent(value)];
      } catch {
        return [name, ""];
      }
    }).filter(([name]) => name),
  );
  next();
});

function requireSameOrigin(req, res, next) {
  const origin = req.get("origin");
  if (isProduction && origin !== publicBaseUrl) {
    return jsonError(res, 403, "Yêu cầu không hợp lệ.", "INVALID_ORIGIN");
  }
  next();
}

function requireAuth(req, res, next) {
  const session = currentSession(req);
  if (!session) return jsonError(res, 401, "Vui lòng đăng nhập để tiếp tục.", "UNAUTHENTICATED");
  if (!session.email_verified) {
    return jsonError(res, 403, "Vui lòng xác nhận email trước khi đăng nhập.", "EMAIL_NOT_VERIFIED");
  }
  req.session = session;
  next();
}

function requireCsrf(req, res, next) {
  const supplied = req.get("x-csrf-token");
  if (!supplied || hash(supplied) !== req.session.csrf_hash) {
    return jsonError(res, 403, "Phiên làm việc đã hết hạn. Vui lòng tải lại trang.", "CSRF_INVALID");
  }
  next();
}

function createSession(res, userId) {
  const token = randomBytes(32).toString("base64url");
  const csrfToken = randomBytes(32).toString("base64url");
  db.prepare(`
    INSERT INTO sessions (token_hash, csrf_hash, user_id, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(hash(token), hash(csrfToken), userId, expiresIn(sessionDays));
  res.cookie(sessionCookie, token, { ...cookieOptions, maxAge: sessionDays * 86_400_000 });
  return csrfToken;
}

function issueAuthToken(userId, purpose) {
  const token = randomBytes(32).toString("base64url");
  const days = purpose === "verify" ? 1 : 1;
  db.prepare("DELETE FROM auth_tokens WHERE user_id = ? AND purpose = ?").run(userId, purpose);
  db.prepare(`
    INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(hash(token), userId, purpose, expiresIn(days));
  return token;
}

function sendVerifyEmail(email, token) {
  const link = `${publicBaseUrl}/verify-email?token=${encodeURIComponent(token)}`;
  return sendAuthEmail({
    to: email,
    subject: "Xác nhận tài khoản Habit",
    text: `Mở liên kết sau để xác nhận email của bạn (có hiệu lực trong 24 giờ):\n\n${link}`,
  });
}

app.post("/api/auth/register", requireSameOrigin, async (req, res, next) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const { password } = req.body;
  if (!validEmail(email)) return jsonError(res, 400, "Email không hợp lệ.", "INVALID_EMAIL");
  if (!validPassword(password)) {
    return jsonError(res, 400, "Mật khẩu cần 10–128 ký tự, gồm ít nhất một chữ cái và một chữ số.", "WEAK_PASSWORD");
  }
  const id = newId();
  const verified = emailVerificationRequired ? 0 : 1;
  try {
    db.exec("BEGIN");
    db.prepare(`
      INSERT INTO users (id, email, password_hash, email_verified) VALUES (?, ?, ?, ?)
    `).run(id, email, passwordHash(password), verified);
    db.prepare("INSERT INTO profiles (id) VALUES (?)").run(id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    if (error.errcode === 2067) {
      return jsonError(res, 409, "Email này đã được đăng ký.", "EMAIL_EXISTS");
    }
    return next(error);
  }

  if (emailVerificationRequired) {
    const token = issueAuthToken(id, "verify");
    try {
      await sendVerifyEmail(email, token);
    } catch (error) {
      return next(error);
    }
    return res.status(202).json({ verificationRequired: true });
  }

  const csrfToken = createSession(res, id);
  return res.status(201).json({ user: safeUser(userById.get(id)), csrfToken });
});

app.post("/api/auth/login", requireSameOrigin, (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  const row = db.prepare("SELECT id, password_hash, email_verified FROM users WHERE email = ?").get(email);
  if (!row || !passwordMatches(password, row.password_hash)) {
    return jsonError(res, 401, "Email hoặc mật khẩu không chính xác.", "INVALID_CREDENTIALS");
  }
  if (!row.email_verified) {
    return jsonError(res, 403, "Vui lòng xác nhận email trước khi đăng nhập.", "EMAIL_NOT_VERIFIED");
  }
  const csrfToken = createSession(res, row.id);
  return res.json({ user: safeUser(userById.get(row.id)), csrfToken });
});

app.get("/api/auth/me", (req, res) => {
  const session = currentSession(req);
  if (!session || !session.email_verified) return res.json({ user: null, csrfToken: null });
  const csrfToken = randomBytes(32).toString("base64url");
  db.prepare("UPDATE sessions SET csrf_hash = ? WHERE token_hash = ?")
    .run(hash(csrfToken), session.token_hash);
  return res.json({ user: safeUser(session), csrfToken });
});

app.post("/api/auth/logout", requireSameOrigin, (req, res) => {
  const token = req.cookies?.[sessionCookie];
  const session = currentSession(req);
  if (session) {
    if (!req.get("x-csrf-token") || hash(req.get("x-csrf-token")) !== session.csrf_hash) {
      return jsonError(res, 403, "Phiên làm việc đã hết hạn. Vui lòng tải lại trang.", "CSRF_INVALID");
    }
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(session.token_hash);
  } else if (token) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hash(token));
  }
  res.clearCookie(sessionCookie, cookieOptions);
  return res.json({ ok: true });
});

app.post("/api/auth/verify", requireSameOrigin, (req, res) => {
  const token = typeof req.body.token === "string" ? req.body.token : "";
  if (!token) return jsonError(res, 400, "Liên kết xác nhận không hợp lệ.", "INVALID_TOKEN");
  const record = db.prepare(`
    SELECT user_id FROM auth_tokens
    WHERE token_hash = ? AND purpose = 'verify' AND expires_at > ?
  `).get(hash(token), new Date().toISOString());
  if (!record) return jsonError(res, 400, "Liên kết đã hết hạn hoặc không hợp lệ.", "INVALID_TOKEN");
  db.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").run(record.user_id);
  db.prepare("DELETE FROM auth_tokens WHERE user_id = ? AND purpose = 'verify'").run(record.user_id);
  const csrfToken = createSession(res, record.user_id);
  return res.json({ user: safeUser(userById.get(record.user_id)), csrfToken });
});

app.post("/api/auth/forgot-password", requireSameOrigin, async (req, res, next) => {
  if (!emailDeliveryConfigured) {
    return jsonError(res, 503, "Chức năng email chưa được cấu hình trên máy chủ.", "EMAIL_NOT_CONFIGURED");
  }
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (validEmail(email)) {
    const user = db.prepare("SELECT id FROM users WHERE email = ? AND email_verified = 1").get(email);
    if (user) {
      const token = issueAuthToken(user.id, "reset");
      const link = `${publicBaseUrl}/reset-password?token=${encodeURIComponent(token)}`;
      try {
        await sendAuthEmail({
          to: email,
          subject: "Đặt lại mật khẩu Habit",
          text: `Mở liên kết sau để đặt lại mật khẩu (có hiệu lực trong 24 giờ):\n\n${link}`,
        });
      } catch (error) {
        return next(error);
      }
    }
  }
  return res.json({ message: "Nếu email tồn tại, hướng dẫn đặt lại mật khẩu đã được gửi." });
});

app.post("/api/auth/reset-password", requireSameOrigin, (req, res) => {
  const token = typeof req.body.token === "string" ? req.body.token : "";
  const { password } = req.body;
  if (!validPassword(password)) {
    return jsonError(res, 400, "Mật khẩu cần 10–128 ký tự, gồm ít nhất một chữ cái và một chữ số.", "WEAK_PASSWORD");
  }
  const record = db.prepare(`
    SELECT user_id FROM auth_tokens
    WHERE token_hash = ? AND purpose = 'reset' AND expires_at > ?
  `).get(hash(token), new Date().toISOString());
  if (!record) return jsonError(res, 400, "Liên kết đã hết hạn hoặc không hợp lệ.", "INVALID_TOKEN");
  db.exec("BEGIN");
  try {
    db.prepare("UPDATE users SET password_hash = ? WHERE id = ?")
      .run(passwordHash(password), record.user_id);
    db.prepare("DELETE FROM auth_tokens WHERE user_id = ?").run(record.user_id);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(record.user_id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  res.clearCookie(sessionCookie, cookieOptions);
  return res.json({ ok: true });
});

app.get("/api/health", (_req, res) => res.json({ ok: true }));
app.use("/api", requireAuth);

app.get("/api/profile", (req, res) => {
  res.json({
    displayName: req.session.display_name,
    email: req.session.email,
    timezone: req.session.timezone,
  });
});

app.put("/api/profile", requireCsrf, (req, res) => {
  if (req.body.displayName !== undefined && req.body.displayName !== null && typeof req.body.displayName !== "string") {
    return jsonError(res, 400, "Tên hiển thị không hợp lệ.", "INVALID_DISPLAY_NAME");
  }
  const displayName = req.body.displayName === null ? null : (req.body.displayName ?? "").trim();
  const timezone = req.body.timezone;
  if (displayName && displayName.length > 100) {
    return jsonError(res, 400, "Tên hiển thị tối đa 100 ký tự.", "INVALID_DISPLAY_NAME");
  }
  if (!isValidTimezone(timezone)) {
    return jsonError(res, 400, "Múi giờ IANA không hợp lệ.", "INVALID_TIMEZONE");
  }
  db.prepare(`
    UPDATE profiles SET display_name = ?, timezone = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ?
  `).run(displayName || null, timezone, req.session.user_id);
  res.json({ user: safeUser(userById.get(req.session.user_id)) });
});

app.get("/api/habits", (req, res) => {
  const isActive = req.query.archived === "true" ? 0 : 1;
  const habits = db.prepare(`
    SELECT id, name, description, icon, color, start_date AS startDate,
           is_active AS isActive, created_at AS createdAt
    FROM habits
    WHERE user_id = ? AND is_active = ?
    ORDER BY created_at ASC
  `).all(req.session.user_id, isActive);
  res.json({ habits });
});

function validateHabit(body, creating) {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (name.length < 1 || name.length > 100) return { error: "Tên thói quen cần từ 1 đến 100 ký tự." };
  if (body.description != null && typeof body.description !== "string") return { error: "Mô tả không hợp lệ." };
  if (body.icon != null && typeof body.icon !== "string") return { error: "Biểu tượng không hợp lệ." };
  const description = typeof body.description === "string" ? body.description.trim() : "";
  if (description.length > 2000) return { error: "Mô tả tối đa 2.000 ký tự." };
  const icon = typeof body.icon === "string" ? body.icon.trim() : "";
  if (icon.length > 50) return { error: "Tên biểu tượng quá dài." };
  const color = body.color ?? "#22C55E";
  if (typeof color !== "string" || !/^#[\da-fA-F]{6}$/.test(color)) {
    return { error: "Màu sắc phải là mã hex hợp lệ." };
  }
  const startDate = body.startDate;
  if (creating && startDate !== undefined && !isValidDate(startDate)) {
    return { error: "Ngày bắt đầu không hợp lệ." };
  }
  return { value: { name, description: description || null, icon: icon || null, color: color.toUpperCase(), startDate } };
}

app.post("/api/habits", requireCsrf, (req, res) => {
  const validation = validateHabit(req.body, true);
  if (validation.error) return jsonError(res, 400, validation.error, "INVALID_HABIT");
  const timezone = req.session.timezone;
  const startDate = validation.value.startDate || dateInTimezone(timezone);
  const id = newId();
  const habit = validation.value;
  db.prepare(`
    INSERT INTO habits (id, user_id, name, description, icon, color, start_date)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.session.user_id, habit.name, habit.description, habit.icon, habit.color, startDate);
  const created = db.prepare(`
    SELECT id, name, description, icon, color, start_date AS startDate,
           is_active AS isActive, created_at AS createdAt
    FROM habits WHERE id = ? AND user_id = ?
  `).get(id, req.session.user_id);
  res.status(201).json({ habit: created });
});

app.patch("/api/habits/:id", requireCsrf, (req, res) => {
  const existing = db.prepare("SELECT * FROM habits WHERE id = ? AND user_id = ?")
    .get(req.params.id, req.session.user_id);
  if (!existing) return jsonError(res, 404, "Không tìm thấy thói quen.", "HABIT_NOT_FOUND");
  const validation = validateHabit({
    name: req.body.name ?? existing.name,
    description: req.body.description === undefined ? existing.description : req.body.description,
    icon: req.body.icon === undefined ? existing.icon : req.body.icon,
    color: req.body.color ?? existing.color,
  }, false);
  if (validation.error) return jsonError(res, 400, validation.error, "INVALID_HABIT");
  if (req.body.isActive !== undefined && typeof req.body.isActive !== "boolean") {
    return jsonError(res, 400, "Trạng thái lưu trữ không hợp lệ.", "INVALID_HABIT_STATUS");
  }
  const isActive = req.body.isActive === undefined ? existing.is_active : Number(req.body.isActive);
  const habit = validation.value;
  db.prepare(`
    UPDATE habits SET name = ?, description = ?, icon = ?, color = ?, is_active = ?,
      updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
    WHERE id = ? AND user_id = ?
  `).run(habit.name, habit.description, habit.icon, habit.color, isActive, req.params.id, req.session.user_id);
  res.json({ ok: true });
});

app.delete("/api/habits/:id", requireCsrf, (req, res) => {
  const result = db.prepare("DELETE FROM habits WHERE id = ? AND user_id = ?")
    .run(req.params.id, req.session.user_id);
  if (!result.changes) return jsonError(res, 404, "Không tìm thấy thói quen.", "HABIT_NOT_FOUND");
  res.json({ ok: true });
});

app.get("/api/logs", (req, res) => {
  const { from, to } = req.query;
  if (!isValidDate(from) || !isValidDate(to) || from > to) {
    return jsonError(res, 400, "Khoảng ngày không hợp lệ.", "INVALID_DATE_RANGE");
  }
  const logs = db.prepare(`
    SELECT habit_id AS habitId, completed_date AS completedDate
    FROM habit_logs
    WHERE user_id = ? AND completed_date BETWEEN ? AND ?
    ORDER BY completed_date
  `).all(req.session.user_id, from, to);
  res.json({ logs });
});

function allowedCompletionDate(date, timezone) {
  if (!isValidDate(date)) return false;
  const today = dateInTimezone(timezone);
  return date >= shiftDate(today, -1) && date <= today;
}

app.post("/api/habits/:id/check-in", requireCsrf, (req, res) => {
  const date = req.body.date;
  if (!allowedCompletionDate(date, req.session.timezone)) {
    return jsonError(res, 400, "Chỉ có thể đánh dấu hôm nay hoặc hôm qua.", "DATE_NOT_ALLOWED");
  }
  const habit = db.prepare("SELECT start_date, is_active FROM habits WHERE id = ? AND user_id = ?")
    .get(req.params.id, req.session.user_id);
  if (!habit) return jsonError(res, 404, "Không tìm thấy thói quen.", "HABIT_NOT_FOUND");
  if (!habit.is_active) return jsonError(res, 409, "Thói quen đã lưu trữ.", "HABIT_ARCHIVED");
  if (date < habit.start_date) {
    return jsonError(res, 400, "Ngày hoàn thành không thể trước ngày bắt đầu.", "BEFORE_START_DATE");
  }
  const result = db.prepare(`
    INSERT INTO habit_logs (id, habit_id, user_id, completed_date)
    VALUES (?, ?, ?, ?) ON CONFLICT (habit_id, completed_date) DO NOTHING
  `).run(randomUUID(), req.params.id, req.session.user_id, date);
  res.json({ changed: result.changes === 1 });
});

app.delete("/api/habits/:id/check-in", requireCsrf, (req, res) => {
  const date = req.query.date;
  if (!allowedCompletionDate(date, req.session.timezone)) {
    return jsonError(res, 400, "Chỉ có thể bỏ đánh dấu hôm nay hoặc hôm qua.", "DATE_NOT_ALLOWED");
  }
  const result = db.prepare(`
    DELETE FROM habit_logs
    WHERE habit_id = ? AND user_id = ? AND completed_date = ?
  `).run(req.params.id, req.session.user_id, date);
  res.json({ changed: result.changes === 1 });
});

app.use("/api", (_req, res) => jsonError(res, 404, "Không tìm thấy API.", "NOT_FOUND"));
app.use((error, _req, res, _next) => {
  console.error(error);
  if (res.headersSent) return;
  return jsonError(res, 500, "Đã xảy ra lỗi máy chủ. Vui lòng thử lại.", "INTERNAL_ERROR");
});

const distPath = resolve(process.cwd(), "dist");
if (existsSync(distPath)) {
  app.use(express.static(distPath));
  app.get("/{*path}", (_req, res) => res.sendFile(resolve(distPath, "index.html")));
}

db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(new Date().toISOString());
db.prepare("DELETE FROM auth_tokens WHERE expires_at <= ?").run(new Date().toISOString());
app.listen(port, () => {
  console.log(`Habit Tracker running at http://localhost:${port}`);
  console.log(`SQLite database: ${databasePath}`);
});
