import nodemailer from "nodemailer";

const port = Number(process.env.SMTP_PORT || 587);
export const emailDeliveryConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM);
const transporter = emailDeliveryConfigured
  ? nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: process.env.SMTP_SECURE === "true",
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
        : undefined,
    })
  : null;

export const emailVerificationRequired =
  process.env.AUTH_REQUIRE_EMAIL_VERIFICATION === "true";

if (emailVerificationRequired && !transporter) {
  throw new Error("SMTP_HOST and SMTP_FROM are required when email verification is enabled.");
}

export async function sendAuthEmail({ to, subject, text }) {
  if (!transporter) {
    throw new Error("Email delivery is not configured. Set SMTP_HOST and SMTP_FROM.");
  }
  await transporter.sendMail({ from: process.env.SMTP_FROM, to, subject, text });
}
