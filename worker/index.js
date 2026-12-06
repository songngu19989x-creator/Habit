import { dateInTimezone, isValidDate, isValidTimezone, shiftDate } from "../server/dates.js";

const SESSION_COOKIE = "habit_session";
const SESSION_DAYS = 14;
const PASSWORD_ITERATIONS = 210_000;

const json = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers });
const errorResponse = (status, message, code) =>
  json({ error: message, code }, status);
const now = () => new Date().toISOString();
const expiresIn = (days) => new Date(Date.now() + days * 86_400_000).toISOString();
const newId = () => crypto.randomUUID();

function addSecurityHeaders(response) {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function bytesToHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(value) {
  return Uint8Array.from(value.match(/.{2}/g) || [], (byte) => parseInt(byte, 16));
}

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hash(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(digest));
}

async function passwordHash(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const derived = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: PASSWORD_ITERATIONS },
    key,
    256,
  );
  return `pbkdf2$${PASSWORD_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(derived))}`;
}

async function passwordMatches(password, stored) {
  const [algorithm, iterationsText, saltText, expectedText] = stored.split("$");
  const iterations = Number(iterationsText);
  if (algorithm !== "pbkdf2" || !Number.isInteger(iterations) || iterations < 100_000 || iterations > 1_000_000) {
    return false;
  }
  if (!/^[\da-f]{32}$/i.test(saltText) || !/^[\da-f]{64}$/i.test(expectedText)) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const derived = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: hexToBytes(saltText), iterations },
    key,
    256,
  ));
  const expected = hexToBytes(expectedText);
  if (derived.length !== expected.length) return false;
  let difference = 0;
  for (let index = 0; index < derived.length; index += 1) difference |= derived[index] ^ expected[index];
  return difference === 0;
}

function cookieValue(request, name) {
  const cookie = request.headers.get("Cookie") || "";
  const entry = cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  if (!entry) return null;
  try {
    return decodeURIComponent(entry.slice(name.length + 1));
  } catch {
    return null;
  }
}

function sessionCookie(token, request) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86_400}`;
}

function clearedSessionCookie(request) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${SESSION_COOKIE}=; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=0`;
}

function safeUser(row) {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    timezone: row.timezone,
  };
}

function validEmail(email) {
  return typeof email === "string" && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function validPassword(password) {
  return typeof password === "string" &&
    password.length >= 10 &&
    password.length <= 128 &&
    /[A-Za-z]/.test(password) &&
    /\d/.test(password);
}

function isEmailVerificationRequired(env) {
  return env.EMAIL_VERIFICATION_REQUIRED === "true";
}

function emailConfigured(env) {
  return Boolean(env.RESEND_API_KEY && env.EMAIL_FROM);
}

function appBaseUrl(request, env) {
  return (env.APP_BASE_URL || new URL(request.url).origin).replace(/\/+$/, "");
}

async function sendAuthEmail(env, { to, subject, text }) {
  if (!emailConfigured(env)) {
    throw new Error("Set RESEND_API_KEY and EMAIL_FROM to enable email delivery.");
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ from: env.EMAIL_FROM, to: [to], subject, text }),
  });
  if (!response.ok) {
    throw new Error(`Email delivery failed with status ${response.status}.`);
  }
}

async function currentSession(request, env) {
  const token = cookieValue(request, SESSION_COOKIE);
  if (!token) return null;
  return env.DB.prepare(`
    SELECT sessions.token_hash, sessions.csrf_hash, sessions.user_id, sessions.expires_at,
           users.id, users.email, users.email_verified, profiles.display_name, profiles.timezone
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    JOIN profiles ON profiles.id = users.id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).bind(await hash(token), now()).first();
}

async function createSession(env, userId) {
  const token = randomToken();
  const csrfToken = randomToken();
  await env.DB.prepare(`
    INSERT INTO sessions (token_hash, csrf_hash, user_id, expires_at)
    VALUES (?, ?, ?, ?)
  `).bind(await hash(token), await hash(csrfToken), userId, expiresIn(SESSION_DAYS)).run();
  return { csrfToken, token };
}

async function issueAuthToken(env, userId, purpose) {
  const token = randomToken();
  const tokenHash = await hash(token);
  await env.DB.batch([
    env.DB.prepare("DELETE FROM auth_tokens WHERE user_id = ? AND purpose = ?").bind(userId, purpose),
    env.DB.prepare(`
      INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at)
      VALUES (?, ?, ?, ?)
    `).bind(tokenHash, userId, purpose, expiresIn(1)),
  ]);
  return token;
}

async function requireSameOrigin(request, env) {
  const origin = request.headers.get("Origin");
  if (origin !== appBaseUrl(request, env)) {
    return errorResponse(403, "Yêu cầu không hợp lệ.", "INVALID_ORIGIN");
  }
  return null;
}

async function requireCsrf(request, session) {
  const supplied = request.headers.get("X-CSRF-Token");
  if (!supplied || await hash(supplied) !== session.csrf_hash) {
    return errorResponse(403, "Phiên làm việc đã hết hạn. Vui lòng tải lại trang.", "CSRF_INVALID");
  }
  return null;
}

async function readJson(request) {
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > 32 * 1024) return null;
    if (raw.length === 0) return {};
    const body = JSON.parse(raw);
    return body && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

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
  return {
    value: {
      name,
      description: description || null,
      icon: icon || null,
      color: color.toUpperCase(),
      startDate,
    },
  };
}

function allowedCompletionDate(date, timezone) {
  if (!isValidDate(date)) return false;
  const today = dateInTimezone(timezone);
  return date >= shiftDate(today, -1) && date <= today;
}

async function handleApi(request, env, url) {
  const { pathname, searchParams } = url;
  const method = request.method.toUpperCase();
  const needsBody = ["POST", "PUT", "PATCH"].includes(method);
  let body = {};
  if (needsBody) {
    body = await readJson(request);
    if (!body) return errorResponse(400, "Nội dung yêu cầu không hợp lệ.", "INVALID_BODY");
  }

  if (method === "GET" && pathname === "/api/health") return json({ ok: true });

  if (pathname.startsWith("/api/auth/")) {
    if (method !== "GET") {
      const originError = await requireSameOrigin(request, env);
      if (originError) return originError;
    }

    if (method === "POST" && pathname === "/api/auth/register") {
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      if (!validEmail(email)) return errorResponse(400, "Email không hợp lệ.", "INVALID_EMAIL");
      if (!validPassword(body.password)) {
        return errorResponse(400, "Mật khẩu cần 10–128 ký tự, gồm ít nhất một chữ cái và một chữ số.", "WEAK_PASSWORD");
      }
      const verificationRequired = isEmailVerificationRequired(env);
      if (verificationRequired && !emailConfigured(env)) {
        return errorResponse(503, "Email chưa được cấu hình trên máy chủ.", "EMAIL_NOT_CONFIGURED");
      }
      const id = newId();
      try {
        await env.DB.batch([
          env.DB.prepare(`
            INSERT INTO users (id, email, password_hash, email_verified) VALUES (?, ?, ?, ?)
          `).bind(id, email, await passwordHash(body.password), verificationRequired ? 0 : 1),
          env.DB.prepare("INSERT INTO profiles (id) VALUES (?)").bind(id),
        ]);
      } catch (error) {
        if (String(error).includes("UNIQUE constraint failed: users.email")) {
          return errorResponse(409, "Email này đã được đăng ký.", "EMAIL_EXISTS");
        }
        throw error;
      }
      if (verificationRequired) {
        const token = await issueAuthToken(env, id, "verify");
        const link = `${appBaseUrl(request, env)}/verify-email?token=${encodeURIComponent(token)}`;
        await sendAuthEmail(env, {
          to: email,
          subject: "Xác nhận tài khoản Habit",
          text: `Mở liên kết sau để xác nhận email của bạn (có hiệu lực trong 24 giờ):\n\n${link}`,
        });
        return json({ verificationRequired: true }, 202);
      }
      const session = await createSession(env, id);
      const user = await env.DB.prepare(`
        SELECT users.id, users.email, profiles.display_name, profiles.timezone
        FROM users JOIN profiles ON profiles.id = users.id WHERE users.id = ?
      `).bind(id).first();
      return json({ user: safeUser(user), csrfToken: session.csrfToken }, 201, {
        "Set-Cookie": sessionCookie(session.token, request),
      });
    }

    if (method === "POST" && pathname === "/api/auth/login") {
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      const password = typeof body.password === "string" ? body.password : "";
      const row = await env.DB.prepare("SELECT id, password_hash, email_verified FROM users WHERE email = ?").bind(email).first();
      if (!row || !await passwordMatches(password, row.password_hash)) {
        return errorResponse(401, "Email hoặc mật khẩu không chính xác.", "INVALID_CREDENTIALS");
      }
      if (!row.email_verified) {
        return errorResponse(403, "Vui lòng xác nhận email trước khi đăng nhập.", "EMAIL_NOT_VERIFIED");
      }
      const session = await createSession(env, row.id);
      const user = await env.DB.prepare(`
        SELECT users.id, users.email, profiles.display_name, profiles.timezone
        FROM users JOIN profiles ON profiles.id = users.id WHERE users.id = ?
      `).bind(row.id).first();
      return json({ user: safeUser(user), csrfToken: session.csrfToken }, 200, {
        "Set-Cookie": sessionCookie(session.token, request),
      });
    }

    if (method === "GET" && pathname === "/api/auth/me") {
      const session = await currentSession(request, env);
      if (!session || !session.email_verified) return json({ user: null, csrfToken: null });
      const csrfToken = randomToken();
      await env.DB.prepare("UPDATE sessions SET csrf_hash = ? WHERE token_hash = ?")
        .bind(await hash(csrfToken), session.token_hash).run();
      return json({ user: safeUser(session), csrfToken });
    }

    if (method === "POST" && pathname === "/api/auth/logout") {
      const session = await currentSession(request, env);
      const token = cookieValue(request, SESSION_COOKIE);
      if (session) {
        const csrfError = await requireCsrf(request, session);
        if (csrfError) return csrfError;
        await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(session.token_hash).run();
      } else if (token) {
        await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await hash(token)).run();
      }
      return json({ ok: true }, 200, { "Set-Cookie": clearedSessionCookie(request) });
    }

    if (method === "POST" && pathname === "/api/auth/verify") {
      const token = typeof body.token === "string" ? body.token : "";
      if (!token) return errorResponse(400, "Liên kết xác nhận không hợp lệ.", "INVALID_TOKEN");
      const record = await env.DB.prepare(`
        SELECT user_id FROM auth_tokens
        WHERE token_hash = ? AND purpose = 'verify' AND expires_at > ?
      `).bind(await hash(token), now()).first();
      if (!record) return errorResponse(400, "Liên kết đã hết hạn hoặc không hợp lệ.", "INVALID_TOKEN");
      await env.DB.batch([
        env.DB.prepare("UPDATE users SET email_verified = 1 WHERE id = ?").bind(record.user_id),
        env.DB.prepare("DELETE FROM auth_tokens WHERE user_id = ? AND purpose = 'verify'").bind(record.user_id),
      ]);
      const session = await createSession(env, record.user_id);
      const user = await env.DB.prepare(`
        SELECT users.id, users.email, profiles.display_name, profiles.timezone
        FROM users JOIN profiles ON profiles.id = users.id WHERE users.id = ?
      `).bind(record.user_id).first();
      return json({ user: safeUser(user), csrfToken: session.csrfToken }, 200, {
        "Set-Cookie": sessionCookie(session.token, request),
      });
    }

    if (method === "POST" && pathname === "/api/auth/forgot-password") {
      if (!emailConfigured(env)) {
        return errorResponse(503, "Chức năng email chưa được cấu hình trên máy chủ.", "EMAIL_NOT_CONFIGURED");
      }
      const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
      if (validEmail(email)) {
        const user = await env.DB.prepare("SELECT id FROM users WHERE email = ? AND email_verified = 1").bind(email).first();
        if (user) {
          const token = await issueAuthToken(env, user.id, "reset");
          const link = `${appBaseUrl(request, env)}/reset-password?token=${encodeURIComponent(token)}`;
          await sendAuthEmail(env, {
            to: email,
            subject: "Đặt lại mật khẩu Habit",
            text: `Mở liên kết sau để đặt lại mật khẩu (có hiệu lực trong 24 giờ):\n\n${link}`,
          });
        }
      }
      return json({ message: "Nếu email tồn tại, hướng dẫn đặt lại mật khẩu đã được gửi." });
    }

    if (method === "POST" && pathname === "/api/auth/reset-password") {
      if (!validPassword(body.password)) {
        return errorResponse(400, "Mật khẩu cần 10–128 ký tự, gồm ít nhất một chữ cái và một chữ số.", "WEAK_PASSWORD");
      }
      const token = typeof body.token === "string" ? body.token : "";
      const record = await env.DB.prepare(`
        SELECT user_id FROM auth_tokens
        WHERE token_hash = ? AND purpose = 'reset' AND expires_at > ?
      `).bind(await hash(token), now()).first();
      if (!record) return errorResponse(400, "Liên kết đã hết hạn hoặc không hợp lệ.", "INVALID_TOKEN");
      await env.DB.batch([
        env.DB.prepare("UPDATE users SET password_hash = ? WHERE id = ?").bind(await passwordHash(body.password), record.user_id),
        env.DB.prepare("DELETE FROM auth_tokens WHERE user_id = ?").bind(record.user_id),
        env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(record.user_id),
      ]);
      return json({ ok: true }, 200, { "Set-Cookie": clearedSessionCookie(request) });
    }
    return errorResponse(404, "Không tìm thấy API.", "NOT_FOUND");
  }

  if (!pathname.startsWith("/api/")) return null;
  const session = await currentSession(request, env);
  if (!session || !session.email_verified) {
    return errorResponse(401, "Vui lòng đăng nhập để tiếp tục.", "UNAUTHENTICATED");
  }
  if (!["GET", "HEAD"].includes(method)) {
    const originError = await requireSameOrigin(request, env);
    if (originError) return originError;
    const csrfError = await requireCsrf(request, session);
    if (csrfError) return csrfError;
  }

  if (method === "GET" && pathname === "/api/profile") {
    return json({ displayName: session.display_name, email: session.email, timezone: session.timezone });
  }

  if (method === "PUT" && pathname === "/api/profile") {
    if (body.displayName !== undefined && body.displayName !== null && typeof body.displayName !== "string") {
      return errorResponse(400, "Tên hiển thị không hợp lệ.", "INVALID_DISPLAY_NAME");
    }
    const displayName = body.displayName === null ? null : (body.displayName ?? "").trim();
    if (displayName && displayName.length > 100) {
      return errorResponse(400, "Tên hiển thị tối đa 100 ký tự.", "INVALID_DISPLAY_NAME");
    }
    if (!isValidTimezone(body.timezone)) return errorResponse(400, "Múi giờ IANA không hợp lệ.", "INVALID_TIMEZONE");
    await env.DB.prepare(`
      UPDATE profiles SET display_name = ?, timezone = ?, updated_at = ?
      WHERE id = ?
    `).bind(displayName || null, body.timezone, now(), session.user_id).run();
    const user = await env.DB.prepare(`
      SELECT users.id, users.email, profiles.display_name, profiles.timezone
      FROM users JOIN profiles ON profiles.id = users.id WHERE users.id = ?
    `).bind(session.user_id).first();
    return json({ user: safeUser(user) });
  }

  if (method === "GET" && pathname === "/api/habits") {
    const isActive = searchParams.get("archived") === "true" ? 0 : 1;
    const result = await env.DB.prepare(`
      SELECT id, name, description, icon, color, start_date AS startDate,
             is_active AS isActive, created_at AS createdAt
      FROM habits WHERE user_id = ? AND is_active = ? ORDER BY created_at ASC
    `).bind(session.user_id, isActive).all();
    return json({ habits: result.results });
  }

  if (method === "POST" && pathname === "/api/habits") {
    const validation = validateHabit(body, true);
    if (validation.error) return errorResponse(400, validation.error, "INVALID_HABIT");
    const habit = validation.value;
    const startDate = habit.startDate || dateInTimezone(session.timezone);
    const id = newId();
    await env.DB.prepare(`
      INSERT INTO habits (id, user_id, name, description, icon, color, start_date)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).bind(id, session.user_id, habit.name, habit.description, habit.icon, habit.color, startDate).run();
    const created = await env.DB.prepare(`
      SELECT id, name, description, icon, color, start_date AS startDate,
             is_active AS isActive, created_at AS createdAt
      FROM habits WHERE id = ? AND user_id = ?
    `).bind(id, session.user_id).first();
    return json({ habit: created }, 201);
  }

  const habitMatch = pathname.match(/^\/api\/habits\/([^/]+)$/);
  if (habitMatch && method === "PATCH") {
    const id = decodeURIComponent(habitMatch[1]);
    const existing = await env.DB.prepare("SELECT * FROM habits WHERE id = ? AND user_id = ?")
      .bind(id, session.user_id).first();
    if (!existing) return errorResponse(404, "Không tìm thấy thói quen.", "HABIT_NOT_FOUND");
    const validation = validateHabit({
      name: body.name ?? existing.name,
      description: body.description === undefined ? existing.description : body.description,
      icon: body.icon === undefined ? existing.icon : body.icon,
      color: body.color ?? existing.color,
    }, false);
    if (validation.error) return errorResponse(400, validation.error, "INVALID_HABIT");
    if (body.isActive !== undefined && typeof body.isActive !== "boolean") {
      return errorResponse(400, "Trạng thái lưu trữ không hợp lệ.", "INVALID_HABIT_STATUS");
    }
    const habit = validation.value;
    const isActive = body.isActive === undefined ? existing.is_active : Number(body.isActive);
    await env.DB.prepare(`
      UPDATE habits SET name = ?, description = ?, icon = ?, color = ?, is_active = ?, updated_at = ?
      WHERE id = ? AND user_id = ?
    `).bind(habit.name, habit.description, habit.icon, habit.color, isActive, now(), id, session.user_id).run();
    return json({ ok: true });
  }

  if (habitMatch && method === "DELETE") {
    const result = await env.DB.prepare("DELETE FROM habits WHERE id = ? AND user_id = ?")
      .bind(decodeURIComponent(habitMatch[1]), session.user_id).run();
    if (!result.meta.changes) return errorResponse(404, "Không tìm thấy thói quen.", "HABIT_NOT_FOUND");
    return json({ ok: true });
  }

  const checkInMatch = pathname.match(/^\/api\/habits\/([^/]+)\/check-in$/);
  if (method === "GET" && pathname === "/api/logs") {
    const from = searchParams.get("from");
    const to = searchParams.get("to");
    if (!isValidDate(from) || !isValidDate(to) || from > to) {
      return errorResponse(400, "Khoảng ngày không hợp lệ.", "INVALID_DATE_RANGE");
    }
    const result = await env.DB.prepare(`
      SELECT habit_id AS habitId, completed_date AS completedDate
      FROM habit_logs WHERE user_id = ? AND completed_date BETWEEN ? AND ?
      ORDER BY completed_date
    `).bind(session.user_id, from, to).all();
    return json({ logs: result.results });
  }

  if (checkInMatch && method === "POST") {
    const date = body.date;
    if (!allowedCompletionDate(date, session.timezone)) {
      return errorResponse(400, "Chỉ có thể đánh dấu hôm nay hoặc hôm qua.", "DATE_NOT_ALLOWED");
    }
    const habit = await env.DB.prepare("SELECT start_date, is_active FROM habits WHERE id = ? AND user_id = ?")
      .bind(decodeURIComponent(checkInMatch[1]), session.user_id).first();
    if (!habit) return errorResponse(404, "Không tìm thấy thói quen.", "HABIT_NOT_FOUND");
    if (!habit.is_active) return errorResponse(409, "Thói quen đã lưu trữ.", "HABIT_ARCHIVED");
    if (date < habit.start_date) return errorResponse(400, "Ngày hoàn thành không thể trước ngày bắt đầu.", "BEFORE_START_DATE");
    const result = await env.DB.prepare(`
      INSERT INTO habit_logs (id, habit_id, user_id, completed_date)
      VALUES (?, ?, ?, ?) ON CONFLICT (habit_id, completed_date) DO NOTHING
    `).bind(newId(), decodeURIComponent(checkInMatch[1]), session.user_id, date).run();
    return json({ changed: result.meta.changes === 1 });
  }

  if (checkInMatch && method === "DELETE") {
    const date = searchParams.get("date");
    if (!allowedCompletionDate(date, session.timezone)) {
      return errorResponse(400, "Chỉ có thể bỏ đánh dấu hôm nay hoặc hôm qua.", "DATE_NOT_ALLOWED");
    }
    const result = await env.DB.prepare(`
      DELETE FROM habit_logs
      WHERE habit_id = ? AND user_id = ? AND completed_date = ?
    `).bind(decodeURIComponent(checkInMatch[1]), session.user_id, date).run();
    return json({ changed: result.meta.changes === 1 });
  }

  return errorResponse(404, "Không tìm thấy API.", "NOT_FOUND");
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) {
      return addSecurityHeaders(await env.ASSETS.fetch(request));
    }
    try {
      const response = await handleApi(request, env, url);
      return addSecurityHeaders(response || errorResponse(404, "Không tìm thấy API.", "NOT_FOUND"));
    } catch (error) {
      console.error("API request failed:", error);
      return addSecurityHeaders(errorResponse(500, "Đã xảy ra lỗi máy chủ. Vui lòng thử lại.", "INTERNAL_ERROR"));
    }
  },
};
