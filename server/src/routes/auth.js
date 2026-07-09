import { Router } from "express";
import { request } from "undici";
import {
  issueSession,
  clearSession,
  requireAuth,
  safeEqual,
} from "../middleware/auth.js";

const router = Router();

// Log in with the single username/password pair from the environment.
router.post("/login", (req, res) => {
  const { username, password } = req.body || {};
  const okUser = safeEqual(username || "", process.env.APP_USERNAME || "");
  const okPass = safeEqual(password || "", process.env.APP_PASSWORD || "");
  if (!okUser || !okPass) {
    return res.status(401).json({ error: "Invalid username or password" });
  }
  issueSession(res, { username: process.env.APP_USERNAME });
  res.json({ ok: true });
});

router.post("/logout", (req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

// Who am I? Returns the login username plus the GitHub identity behind the PAT
// (for the avatar/handle in the top bar).
router.get("/me", requireAuth, async (req, res) => {
  try {
    const gh = await githubUser();
    res.json({
      username: req.session.username,
      login: gh.login,
      name: gh.name,
      avatarUrl: gh.avatar_url,
    });
  } catch {
    // Still authenticated even if the GitHub profile lookup fails.
    res.json({ username: req.session.username });
  }
});

async function githubUser() {
  const res = await request("https://api.github.com/user", {
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "GitDrive",
    },
  });
  if (res.statusCode >= 400) throw new Error("Failed to load GitHub profile");
  return res.body.json();
}

export default router;
