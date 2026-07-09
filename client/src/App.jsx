import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  File,
  FileText,
  FileJson,
  Image,
  FileArchive,
  Film,
  Music,
  Table,
  Code,
  Folder,
  FolderPlus,
  FolderInput,
  Upload,
  Download,
  Trash2,
  ChevronRight,
  X,
} from "lucide-react";
import { api } from "./api.js";

const STORAGE_CAP_MB = 1000;
const MAX_FILE_MB = 25;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;

const GH_ICON = (
  <svg viewBox="0 0 16 16">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
  </svg>
);

const fmtMB = (bytes) => (bytes / (1024 * 1024)).toFixed(2);
const joinPath = (dir, name) => (dir ? `${dir}/${name}` : name);

function FileIcon({ name, size = 17 }) {
  const ext = (name.split(".").pop() || "").toLowerCase();
  const map = {
    png: Image, jpg: Image, jpeg: Image, gif: Image, svg: Image, webp: Image,
    zip: FileArchive, rar: FileArchive, "7z": FileArchive,
    mp4: Film, mov: Film, avi: Film, mp3: Music, wav: Music,
    txt: FileText, md: FileText, pdf: FileText,
    json: FileJson, csv: Table,
    js: Code, html: Code, css: Code, py: Code,
  };
  const Icon = map[ext] || File;
  return <Icon size={size} strokeWidth={1.75} />;
}

function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read file: " + file.name));
    reader.onload = () => resolve(reader.result.substring(reader.result.indexOf(",") + 1));
    reader.readAsDataURL(file);
  });
}

export default function App() {
  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState(null);
  const [repos, setRepos] = useState([]);
  const [selectedRepo, setSelectedRepo] = useState(null);

  const [path, setPath] = useState("");
  const [entries, setEntries] = useState([]);
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [selected, setSelected] = useState(() => new Set());

  const [upload, setUpload] = useState(null); // { name, pct }
  const [pendingDelete, setPendingDelete] = useState(null); // items[]
  const [newFolderOpen, setNewFolderOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [working, setWorking] = useState(null); // label shown during move/delete

  const [toasts, setToasts] = useState([]);
  const toast = useCallback((message, type) => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, message, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
  }, []);

  useEffect(() => {
    api.me().then(setUser).catch(() => setUser(null)).finally(() => setBooting(false));
  }, []);

  useEffect(() => {
    if (!user) return;
    api
      .repos()
      .then((r) => {
        setRepos(r);
        if (r.length) setSelectedRepo(r[0].full_name);
      })
      .catch((e) => toast(e.message, "error"));
  }, [user, toast]);

  const loadEntries = useCallback(
    async (repo, dir) => {
      if (!repo) return;
      setEntriesLoading(true);
      setSelected(new Set());
      try {
        setEntries(await api.contents(repo, dir));
      } catch (e) {
        toast(e.message, "error");
        setEntries([]);
      } finally {
        setEntriesLoading(false);
      }
    },
    [toast]
  );

  // Reset to root when switching repos.
  useEffect(() => {
    setPath("");
  }, [selectedRepo]);

  useEffect(() => {
    if (selectedRepo) loadEntries(selectedRepo, path);
  }, [selectedRepo, path, loadEntries]);

  const reload = () => loadEntries(selectedRepo, path);

  const files = useMemo(() => entries.filter((e) => e.type === "file"), [entries]);
  const usedBytes = useMemo(() => files.reduce((s, f) => s + (f.size || 0), 0), [files]);
  const usedPct = Math.min(100, (usedBytes / (STORAGE_CAP_MB * 1024 * 1024)) * 100);

  const selectedEntries = useMemo(
    () => entries.filter((e) => selected.has(e.path)),
    [entries, selected]
  );

  function toggleSelect(entry) {
    setSelected((prev) => {
      const next = new Set(prev);
      next.has(entry.path) ? next.delete(entry.path) : next.add(entry.path);
      return next;
    });
  }

  function toggleSelectAll() {
    setSelected((prev) =>
      prev.size === entries.length ? new Set() : new Set(entries.map((e) => e.path))
    );
  }

  // ---- uploads ----
  async function handleFiles(fileList) {
    if (!selectedRepo) return toast("Select a repository first.", "warn");
    for (const file of Array.from(fileList)) await uploadOne(file);
    await reload();
  }

  async function uploadOne(file) {
    if (file.size > MAX_FILE_BYTES)
      return toast(`"${file.name}" is over the ${MAX_FILE_MB}MB limit.`, "error");
    try {
      setUpload({ name: file.name, pct: 20 });
      const contentBase64 = await readFileAsBase64(file);
      setUpload({ name: file.name, pct: 60 });
      const existing = files.find((f) => f.name === file.name);
      await api.upload(selectedRepo, {
        path: joinPath(path, file.name),
        contentBase64,
        sha: existing?.sha,
      });
      setUpload({ name: file.name, pct: 100 });
      toast(`"${file.name}" uploaded.`, "success");
    } catch (e) {
      toast(`Upload failed for "${file.name}": ${e.message}`, "error");
    } finally {
      setTimeout(() => setUpload(null), 600);
    }
  }

  // ---- folders ----
  async function createFolder(name) {
    setNewFolderOpen(false);
    const folderPath = joinPath(path, name);
    try {
      await api.createFolder(selectedRepo, folderPath);
      // Optimistically show the folder now; GitHub's listing is eventually
      // consistent and may not include it on an immediate refetch.
      setEntries((prev) => {
        if (prev.some((e) => e.path === folderPath)) return prev;
        const next = [
          ...prev,
          { name, path: folderPath, type: "dir", sha: null, size: 0 },
        ];
        return next.sort((a, b) =>
          a.type === b.type ? a.name.localeCompare(b.name) : a.type === "dir" ? -1 : 1
        );
      });
      toast(`Folder "${name}" created.`, "success");
    } catch (e) {
      toast(`Could not create folder: ${e.message}`, "error");
    }
  }

  // ---- move ----
  async function doMove(dest) {
    setMoveOpen(false);
    const items = selectedEntries
      .filter((e) => e.type === "file")
      .map((e) => ({ path: e.path, sha: e.sha }));
    if (!items.length) return toast("Select at least one file to move.", "warn");
    setWorking(`Moving ${items.length} file(s)…`);
    try {
      const r = await api.move(selectedRepo, items, dest);
      toast(`Moved ${r.moved} file(s).`, "success");
      await reload();
    } catch (e) {
      toast(`Move failed: ${e.message}`, "error");
    } finally {
      setWorking(null);
    }
  }

  // ---- delete ----
  async function confirmDelete() {
    const items = pendingDelete;
    setPendingDelete(null);
    if (!items?.length) return;
    setWorking(`Deleting ${items.length} item(s)…`);
    try {
      await api.remove(
        selectedRepo,
        items.map((e) => ({ path: e.path, type: e.type }))
      );
      toast(`Deleted ${items.length} item(s).`, "success");
      await reload();
    } catch (e) {
      toast(`Delete failed: ${e.message}`, "error");
    } finally {
      setWorking(null);
    }
  }

  async function logout() {
    await api.logout().catch(() => {});
    setUser(null);
    setRepos([]);
    setSelectedRepo(null);
    setEntries([]);
  }

  if (booting)
    return (
      <div className="center-view">
        <span className="spinner" /> Loading…
      </div>
    );

  if (!user) return <LoginView onLoggedIn={setUser} toast={toast} />;

  const hasSelection = selected.size > 0;
  const selectableFiles = selectedEntries.filter((e) => e.type === "file").length;

  return (
    <div id="app">
      <Topbar
        user={user}
        repos={repos}
        selectedRepo={selectedRepo}
        onSelectRepo={setSelectedRepo}
        onLogout={logout}
      />
      <div id="dashboard">
        <div className="panel">
          <h2>Storage</h2>
          <div className="analytics-row">
            <span className="big">{fmtMB(usedBytes)} MB</span>
            <span className="sub">in this folder · cap {STORAGE_CAP_MB} MB</span>
          </div>
          <div className="progress-track">
            <div
              className={"progress-fill" + (usedPct > 85 ? " warn" : "")}
              style={{ width: usedPct + "%" }}
            />
          </div>
        </div>

        <div className="panel">
          <h2>Upload</h2>
          <Dropzone onFiles={handleFiles} />
          {upload && (
            <div className="upload-progress-wrap">
              <div className="upload-progress-label">
                <span>{upload.name}</span>
                <span>{Math.round(upload.pct)}%</span>
              </div>
              <div className="progress-track">
                <div className="progress-fill" style={{ width: upload.pct + "%" }} />
              </div>
            </div>
          )}
        </div>

        <div className="panel">
          <div className="explorer-head">
            <Breadcrumb path={path} onNavigate={setPath} />
            <div className="explorer-actions">
              <button className="btn-sm" onClick={() => setNewFolderOpen(true)}>
                <FolderPlus size={15} strokeWidth={1.75} /> New folder
              </button>
            </div>
          </div>

          {working && (
            <div className="working-wrap">
              <div className="upload-progress-label">
                <span>{working}</span>
              </div>
              <div className="progress-track">
                <div className="progress-fill indeterminate" />
              </div>
            </div>
          )}

          {hasSelection && (
            <div className="selection-bar">
              <span>{selected.size} selected</span>
              <div className="spacer" />
              <button
                className="btn-sm"
                disabled={selectableFiles === 0}
                onClick={() => setMoveOpen(true)}
              >
                <FolderInput size={15} strokeWidth={1.75} /> Move
              </button>
              <button className="btn-sm danger" onClick={() => setPendingDelete(selectedEntries)}>
                <Trash2 size={15} strokeWidth={1.75} /> Delete
              </button>
              <button className="btn-sm" onClick={() => setSelected(new Set())}>
                <X size={15} strokeWidth={1.75} />
              </button>
            </div>
          )}

          <Explorer
            entries={entries}
            loading={entriesLoading}
            selected={selected}
            allChecked={entries.length > 0 && selected.size === entries.length}
            repo={selectedRepo}
            onToggle={toggleSelect}
            onToggleAll={toggleSelectAll}
            onOpen={(dir) => setPath(dir.path)}
            onDelete={(entry) => setPendingDelete([entry])}
          />
        </div>
      </div>

      <ToastStack toasts={toasts} />

      {newFolderOpen && (
        <NewFolderModal onCancel={() => setNewFolderOpen(false)} onCreate={createFolder} />
      )}

      {moveOpen && (
        <MoveModal
          count={selectableFiles}
          currentPath={path}
          onCancel={() => setMoveOpen(false)}
          onMove={doMove}
        />
      )}

      {pendingDelete && (
        <Modal
          title={`Delete ${pendingDelete.length} item(s)`}
          body={
            pendingDelete.some((e) => e.type === "dir")
              ? "Folders and all their contents will be permanently deleted. This cannot be undone."
              : "These files will be permanently deleted. This cannot be undone."
          }
          onCancel={() => setPendingDelete(null)}
          onConfirm={confirmDelete}
        />
      )}
    </div>
  );
}

function LoginView({ onLoggedIn, toast }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef(null);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.login(username, password);
      onLoggedIn(await api.me());
    } catch (err) {
      toast(err.message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div id="login-view">
      <form className="login-card" onSubmit={submit}>
        <div className="login-logo">{GH_ICON}</div>
        <h1>Welcome to GitDrive</h1>
        <p>Sign in to access your GitHub-powered cloud storage.</p>
        <input
          className="login-input"
          type="text"
          placeholder="Username"
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              passwordRef.current?.focus();
            }
          }}
          required
        />
        <input
          ref={passwordRef}
          className="login-input"
          type="password"
          placeholder="Password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
        <button className="btn-github" type="submit" disabled={busy}>
          {busy ? "Signing in…" : "Sign In"}
        </button>
      </form>
    </div>
  );
}

function Topbar({ user, repos, selectedRepo, onSelectRepo, onLogout }) {
  return (
    <div id="topbar">
      <div className="brand">
        <span className="dot" /> GitDrive
      </div>
      <div id="repo-select-wrap">
        <label htmlFor="repo-select">Repository</label>
        <select
          id="repo-select"
          value={selectedRepo || ""}
          onChange={(e) => onSelectRepo(e.target.value)}
        >
          {repos.length === 0 && <option>No repositories found</option>}
          {repos.map((r) => (
            <option key={r.full_name} value={r.full_name}>
              {r.full_name}
              {r.private ? " (private)" : ""}
            </option>
          ))}
        </select>
      </div>
      <div className="spacer" />
      <div className="user-chip">
        {user.avatarUrl && <img src={user.avatarUrl} alt="" />}
        <span>{user.login || user.username}</span>
      </div>
      <button className="btn-logout" onClick={onLogout}>
        Log Out
      </button>
    </div>
  );
}

function Breadcrumb({ path, onNavigate }) {
  const segs = path ? path.split("/") : [];
  return (
    <div className="breadcrumb">
      <button className="crumb" onClick={() => onNavigate("")}>
        Root
      </button>
      {segs.map((seg, i) => {
        const target = segs.slice(0, i + 1).join("/");
        return (
          <span key={target} className="crumb-part">
            <ChevronRight size={14} strokeWidth={1.75} className="crumb-sep" />
            <button className="crumb" onClick={() => onNavigate(target)}>
              {seg}
            </button>
          </span>
        );
      })}
    </div>
  );
}

function Dropzone({ onFiles }) {
  const inputRef = useRef(null);
  const [over, setOver] = useState(false);
  const stop = (e) => {
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div
      id="dropzone"
      className={over ? "dragover" : ""}
      onClick={() => inputRef.current?.click()}
      onDragEnter={(e) => {
        stop(e);
        setOver(true);
      }}
      onDragOver={(e) => {
        stop(e);
        setOver(true);
      }}
      onDragLeave={(e) => {
        stop(e);
        setOver(false);
      }}
      onDrop={(e) => {
        stop(e);
        setOver(false);
        if (e.dataTransfer.files?.length) onFiles(e.dataTransfer.files);
      }}
    >
      <div className="icon">
        <Upload size={22} strokeWidth={1.75} />
      </div>
      <p>
        <strong>Drag & drop</strong> files here, or click to browse
      </p>
      <div className="hint">Uploads into the current folder · {MAX_FILE_MB}MB per file</div>
      <input
        ref={inputRef}
        id="file-input"
        type="file"
        multiple
        onChange={(e) => {
          if (e.target.files.length) onFiles(e.target.files);
          e.target.value = "";
        }}
      />
    </div>
  );
}

function Explorer({
  entries,
  loading,
  selected,
  allChecked,
  repo,
  onToggle,
  onToggleAll,
  onOpen,
  onDelete,
}) {
  if (loading)
    return (
      <div className="empty-state">
        <span className="spinner" /> Loading…
      </div>
    );
  if (!entries.length)
    return <div className="empty-state">This folder is empty. Upload a file or create a folder.</div>;

  return (
    <div>
      <div className="file-row head">
        <input type="checkbox" checked={allChecked} onChange={onToggleAll} />
        <span className="col-name">Name</span>
        <span className="col-actions" />
      </div>
      {entries.map((e) => (
        <div className={"file-row" + (selected.has(e.path) ? " selected" : "")} key={e.path}>
          <input
            type="checkbox"
            checked={selected.has(e.path)}
            onChange={() => onToggle(e)}
          />
          <div className="file-icon">
            {e.type === "dir" ? <Folder size={17} strokeWidth={1.75} /> : <FileIcon name={e.name} />}
          </div>
          <div className="file-meta">
            {e.type === "dir" ? (
              <button className="file-name link" onClick={() => onOpen(e)} title={e.name}>
                {e.name}
              </button>
            ) : (
              <div className="file-name" title={e.name}>
                {e.name}
              </div>
            )}
            <div className="file-size">{e.type === "dir" ? "Folder" : fmtMB(e.size) + " MB"}</div>
          </div>
          <div className="file-actions">
            {e.type === "file" && (
              <a className="btn-sm" href={api.downloadUrl(repo, e.path, e.name)} title="Download">
                <Download size={15} strokeWidth={1.75} />
              </a>
            )}
            <button className="btn-sm danger" onClick={() => onDelete(e)} title="Delete">
              <Trash2 size={15} strokeWidth={1.75} />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function NewFolderModal({ onCancel, onCreate }) {
  const [name, setName] = useState("");
  const ref = useRef(null);
  useEffect(() => ref.current?.focus(), []);
  const valid = /^[^/\\]+$/.test(name.trim());
  return (
    <div id="modal-overlay" onClick={(e) => e.target.id === "modal-overlay" && onCancel()}>
      <form
        className="modal-box"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onCreate(name.trim());
        }}
      >
        <h3>New folder</h3>
        <input
          ref={ref}
          className="login-input"
          placeholder="Folder name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <div className="modal-actions">
          <button type="button" className="btn-cancel" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn-danger create" disabled={!valid}>
            Create
          </button>
        </div>
      </form>
    </div>
  );
}

function MoveModal({ count, currentPath, onCancel, onMove }) {
  const [dest, setDest] = useState("");
  const ref = useRef(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div id="modal-overlay" onClick={(e) => e.target.id === "modal-overlay" && onCancel()}>
      <form
        className="modal-box"
        onSubmit={(e) => {
          e.preventDefault();
          onMove(dest.trim());
        }}
      >
        <h3>Move {count} file(s)</h3>
        <p>
          Destination folder path (leave empty for the repository root). It will be created if it
          doesn't exist.
        </p>
        <input
          ref={ref}
          className="login-input"
          placeholder="e.g. docs/archive"
          value={dest}
          onChange={(e) => setDest(e.target.value)}
        />
        {currentPath && <p className="move-hint">Currently in: {currentPath}</p>}
        <div className="modal-actions">
          <button type="button" className="btn-cancel" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn-danger create">
            Move
          </button>
        </div>
      </form>
    </div>
  );
}

function ToastStack({ toasts }) {
  return (
    <div id="toast-stack">
      {toasts.map((t) => (
        <div key={t.id} className={"toast" + (t.type ? " " + t.type : "")}>
          {t.message}
        </div>
      ))}
    </div>
  );
}

function Modal({ title, body, onCancel, onConfirm }) {
  return (
    <div id="modal-overlay" onClick={(e) => e.target.id === "modal-overlay" && onCancel()}>
      <div className="modal-box">
        <h3>{title}</h3>
        <p>{body}</p>
        <div className="modal-actions">
          <button className="btn-cancel" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn-danger" onClick={onConfirm}>
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}
