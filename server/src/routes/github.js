import { Router } from "express";
import { request } from "undici";
import { requireAuth } from "../middleware/auth.js";

const router = Router();
const MAX_FILE_MB = 25;

// Every route requires a valid session; the GitHub token comes from env.
router.use(requireAuth);

function gh(req, path, opts = {}) {
  return request(`https://api.github.com${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "GitDrive",
      ...(opts.headers || {}),
    },
  });
}

// Fetch + parse JSON, throwing on GitHub errors.
async function ghJson(req, path, opts) {
  const r = await gh(req, path, opts);
  const data = await r.body.json().catch(() => ({}));
  if (r.statusCode >= 400) {
    const err = new Error(data.message || `GitHub responded ${r.statusCode}`);
    err.status = r.statusCode;
    throw err;
  }
  return data;
}

const json = (body) => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

// ---- Git Data API helpers (atomic multi-file commits) --------------------

async function getBase(req, o, r) {
  const repo = await ghJson(req, `/repos/${o}/${r}`);
  const branch = repo.default_branch;
  const ref = await ghJson(req, `/repos/${o}/${r}/git/ref/heads/${branch}`);
  const commit = await ghJson(req, `/repos/${o}/${r}/git/commits/${ref.object.sha}`);
  return { branch, commitSha: ref.object.sha, treeSha: commit.tree.sha };
}

// additions: [{ path, sha, mode? }]  deletions: [path]  -> one commit.
async function commitChanges(req, o, r, { additions = [], deletions = [], message, base }) {
  base = base || (await getBase(req, o, r));
  const tree = [
    ...additions.map((a) => ({ path: a.path, mode: a.mode || "100644", type: "blob", sha: a.sha })),
    ...deletions.map((p) => ({ path: p, mode: "100644", type: "blob", sha: null })),
  ];
  if (!tree.length) return;
  const newTree = await ghJson(
    req,
    `/repos/${o}/${r}/git/trees`,
    json({ base_tree: base.treeSha, tree })
  );
  const commit = await ghJson(
    req,
    `/repos/${o}/${r}/git/commits`,
    json({ message, tree: newTree.sha, parents: [base.commitSha] })
  );
  await ghJson(req, `/repos/${o}/${r}/git/refs/heads/${base.branch}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sha: commit.sha }),
  });
}

// ---- Listing --------------------------------------------------------------

// List the user's repos (usable as storage buckets).
router.get("/repos", async (req, res) => {
  try {
    const r = await gh(req, "/user/repos?sort=pushed&direction=desc&per_page=100");
    const data = await r.body.json();
    if (r.statusCode >= 400) return res.status(r.statusCode).json(data);
    res.json(data.map((x) => ({ full_name: x.full_name, private: x.private })));
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// List files AND folders at a path. Query: ?path=folder/sub (optional)
router.get("/repos/:owner/:repo/contents", async (req, res) => {
  const { owner, repo } = req.params;
  const path = (req.query.path || "").replace(/^\/+|\/+$/g, "");
  try {
    const r = await gh(req, `/repos/${owner}/${repo}/contents/${encodeURI(path)}`);
    if (r.statusCode === 404) return res.json([]);
    const data = await r.body.json();
    if (r.statusCode >= 400) return res.status(r.statusCode).json(data);
    const entries = (Array.isArray(data) ? data : [])
      .filter((i) => i.name !== ".gitkeep") // hide folder placeholders
      .map((i) => ({
        name: i.name,
        path: i.path,
        type: i.type, // "file" | "dir"
        sha: i.sha,
        size: i.size,
      }))
      .sort((a, b) =>
        a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1
      );
    res.json(entries);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// ---- Download -------------------------------------------------------------

router.get("/repos/:owner/:repo/download", async (req, res) => {
  const { owner, repo } = req.params;
  const { path, name } = req.query;
  if (!path) return res.status(400).json({ error: "path required" });
  try {
    const r = await gh(req, `/repos/${owner}/${repo}/contents/${encodeURI(path)}`, {
      headers: { Accept: "application/vnd.github.raw" },
    });
    if (r.statusCode >= 400) {
      const data = await r.body.json().catch(() => ({}));
      return res.status(r.statusCode).json(data);
    }
    const filename = (name || path.split("/").pop() || "download").replace(/"/g, "");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    const type = r.headers["content-type"];
    if (type) res.setHeader("Content-Type", type);
    for await (const chunk of r.body) res.write(chunk);
    res.end();
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// ---- Upload ---------------------------------------------------------------

// Body: { path, contentBase64, sha? }  (path is the full path incl. folders)
router.put("/repos/:owner/:repo/contents", async (req, res) => {
  const { owner, repo } = req.params;
  const { path, contentBase64, sha } = req.body || {};
  if (!path || !contentBase64)
    return res.status(400).json({ error: "path and contentBase64 required" });

  const approxBytes = Math.floor((contentBase64.length * 3) / 4);
  if (approxBytes > MAX_FILE_MB * 1024 * 1024)
    return res.status(413).json({ error: `File exceeds ${MAX_FILE_MB}MB limit` });

  try {
    const name = path.split("/").pop();
    const r = await gh(req, `/repos/${owner}/${repo}/contents/${encodeURI(path)}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: sha ? `Update ${name} via GitDrive` : `Upload ${name} via GitDrive`,
        content: contentBase64,
        ...(sha ? { sha } : {}),
      }),
    });
    const data = await r.body.json();
    res.status(r.statusCode).json(data);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// ---- Folders --------------------------------------------------------------

// Create an (empty) folder via a .gitkeep placeholder. Body: { path }
router.post("/repos/:owner/:repo/folders", async (req, res) => {
  const { owner, repo } = req.params;
  const path = (req.body?.path || "").replace(/^\/+|\/+$/g, "");
  if (!path) return res.status(400).json({ error: "path required" });
  try {
    const r = await gh(req, `/repos/${owner}/${repo}/contents/${encodeURI(path)}/.gitkeep`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: `Create folder ${path} via GitDrive`, content: "" }),
    });
    const data = await r.body.json();
    res.status(r.statusCode).json(data);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// ---- Move (bulk, files) ---------------------------------------------------

// Body: { items: [{ path, sha }], dest }  -> move files into dest folder.
router.post("/repos/:owner/:repo/move", async (req, res) => {
  const { owner, repo } = req.params;
  const items = req.body?.items || [];
  const dest = (req.body?.dest || "").replace(/^\/+|\/+$/g, "");
  if (!items.length) return res.status(400).json({ error: "no items" });

  const additions = [];
  const deletions = [];
  for (const it of items) {
    const base = it.path.split("/").pop();
    const newPath = dest ? `${dest}/${base}` : base;
    if (newPath === it.path) continue; // no-op (same folder)
    additions.push({ path: newPath, sha: it.sha });
    deletions.push(it.path);
  }
  if (!additions.length) return res.json({ ok: true, moved: 0 });

  try {
    await commitChanges(req, owner, repo, {
      additions,
      deletions,
      message: `Move ${additions.length} file(s) via GitDrive`,
    });
    res.json({ ok: true, moved: additions.length });
  } catch (err) {
    res.status(err.status || 502).json({ error: err.message });
  }
});

// ---- Delete (bulk; files and/or folders) ----------------------------------

// Body: { items: [{ path, type }] }  -> delete files and recurse into folders.
router.post("/repos/:owner/:repo/delete", async (req, res) => {
  const { owner, repo } = req.params;
  const items = req.body?.items || [];
  if (!items.length) return res.status(400).json({ error: "no items" });

  try {
    const base = await getBase(req, owner, repo);
    const deletions = [];
    const dirs = items.filter((i) => i.type === "dir");
    for (const f of items.filter((i) => i.type !== "dir")) deletions.push(f.path);

    if (dirs.length) {
      const tree = await ghJson(
        req,
        `/repos/${owner}/${repo}/git/trees/${base.treeSha}?recursive=1`
      );
      for (const d of dirs) {
        const prefix = d.path.replace(/\/+$/, "") + "/";
        for (const e of tree.tree)
          if (e.type === "blob" && e.path.startsWith(prefix)) deletions.push(e.path);
      }
    }

    await commitChanges(req, owner, repo, {
      base,
      deletions,
      message: `Delete ${deletions.length} item(s) via GitDrive`,
    });
    res.json({ ok: true, deleted: deletions.length });
  } catch (err) {
    res.status(err.status || 502).json({ error: err.message });
  }
});

export default router;
