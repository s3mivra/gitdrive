# GitDrive (single-user)

Turn any GitHub repository into cloud storage. Rebuilt from the original
single-file `index.html` prototype into a **React + Express** app:

- **Express + Node**: OAuth token exchange, session cookies, and a proxy to
  the GitHub Contents API (so the token never reaches the browser).
- **React (Vite)**: the dashboard UI.

There's **no database**. It's a single-user app: you log in with a
username/password pair from `.env`, and the server talks to GitHub using a
Personal Access Token (PAT), also from `.env`.

The original `index.html` is kept for reference.

```
backup/
├── server/     Express API (no DB)
├── client/     React (Vite) frontend
└── index.html  original single-file prototype (reference)
```

## Why the architecture changed

The prototype stored a GitHub token in `localStorage`. Now login is a simple
username/password check against `.env`; on success the server issues an
httpOnly session cookie. All GitHub calls use a Personal Access Token that lives
only on the server. The React app talks solely to `/api/*` and never sees the PAT.

## Prerequisites

- Node 18+
- A GitHub Personal Access Token with `repo` scope (classic) or Contents
  read/write (fine-grained): https://github.com/settings/tokens

## 1. Server

```bash
cd server
cp .env.example .env        # set APP_USERNAME, APP_PASSWORD, GITHUB_TOKEN, JWT_SECRET
npm install
npm run dev                 # http://localhost:4000
```

## 2. Client

```bash
cd client
npm install
npm run dev                 # http://localhost:5173
```

Open http://localhost:5173 and click **Sign in with GitHub**.
Vite proxies `/api` to the server in dev, so cookies stay same-origin.

## Deploying

- **Client:** `npm run build` → deploy `client/dist` (Netlify, Vercel, S3, etc.).
- **Server:** deploy `server/` to Render / Railway / Fly / a VM. All config is
  environment variables, no database to provision.
- Set `CLIENT_ORIGIN` to your deployed client URL, and set a strong
  `APP_PASSWORD` and `JWT_SECRET` in the server's environment.
- In production the session cookie is `secure` (HTTPS only). If the client and
  server are on different domains, you'll need `sameSite: "none"` + HTTPS on the
  cookie in `server/src/middleware/auth.js`.

## Notes / limits (inherited from the GitHub Contents API)

- 25 MB hard limit per file; ~100 MB is GitHub's practical repo file ceiling.
- The 1000 MB "storage cap" is a soft UI figure, not enforced by GitHub.
- Files live at the repo root only (matching the prototype).
