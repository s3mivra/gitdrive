import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import authRoutes from "./routes/auth.js";
import githubRoutes from "./routes/github.js";

const app = express();

// Behind Render's TLS-terminating proxy; needed for Secure cookies.
app.set("trust proxy", 1);

app.use(
  cors({
    origin: process.env.CLIENT_ORIGIN,
    credentials: true, // allow the session cookie
  })
);
app.use(express.json({ limit: "35mb" })); // base64 uploads are bulky
app.use(cookieParser());

app.get("/api/health", (req, res) => res.json({ ok: true }));
app.use("/api/auth", authRoutes);
app.use("/api/github", githubRoutes);

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`[server] listening on :${PORT}`));
