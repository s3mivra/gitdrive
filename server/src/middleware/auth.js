import jwt from "jsonwebtoken";
import crypto from "node:crypto";

export const SESSION_COOKIE = "gitdrive_session";

const isProd = process.env.NODE_ENV === "production";

// In production the client and server are on different domains, so the cookie
// must be SameSite=None + Secure to be sent on cross-site requests.
const cookieOptions = {
  httpOnly: true,
  sameSite: isProd ? "none" : "lax",
  secure: isProd,
  path: "/",
};

// Marks the browser as logged in. No GitHub token is stored here; the server
// uses its own env PAT for GitHub calls.
export function issueSession(res, payload) {
  const token = jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: "30d" });
  res.cookie(SESSION_COOKIE, token, {
    ...cookieOptions,
    maxAge: 30 * 24 * 60 * 60 * 1000,
  });
}

export function clearSession(res) {
  res.clearCookie(SESSION_COOKIE, cookieOptions);
}

export function requireAuth(req, res, next) {
  try {
    const raw = req.cookies?.[SESSION_COOKIE];
    if (!raw) return res.status(401).json({ error: "Not authenticated" });
    req.session = jwt.verify(raw, process.env.JWT_SECRET);
    next();
  } catch {
    return res.status(401).json({ error: "Invalid session" });
  }
}

// Constant-time string compare to avoid leaking length/content via timing.
export function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}
