/* KoboDesk Node server: serves the website, the /api, and the daily reminder job.
   Runs anywhere Node 20+ runs: Render, Railway, Fly.io, Koyeb, Heroku, a VPS, cPanel Node apps, Docker.
   Start:  npm start        Data:  ./data (set DATA_DIR) or Redis (set UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN) */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { configure, restStorage, env } from "./src/core.mjs";
import { handle } from "./src/api.mjs";
import { runReminders } from "./src/remind.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, "public");
const PORT = Number(process.env.PORT) || 3000;

/* ---------- storage: Redis over HTTPS if configured, otherwise one JSON file per record on disk ---------- */
const fileStorage = (dir) => {
  const enc = (s) => encodeURIComponent(s).replace(/\./g, "%2E").replace(/\*/g, "%2A");
  const file = (ns, k) => path.join(dir, enc(ns), enc(k) + ".json");
  return {
    name: "file:" + dir,
    async get(ns, k) { try { return await fs.promises.readFile(file(ns, k), "utf8"); } catch (e) { if (e.code === "ENOENT") return null; throw e; } },
    async set(ns, k, v) {
      const f = file(ns, k); await fs.promises.mkdir(path.dirname(f), { recursive: true });
      const tmp = f + "." + process.pid + "." + Date.now() + ".tmp";
      await fs.promises.writeFile(tmp, v); await fs.promises.rename(tmp, f);   // atomic replace: a crash never leaves a half-written file
    },
    async del(ns, k) { try { await fs.promises.unlink(file(ns, k)); } catch (e) { if (e.code !== "ENOENT") throw e; } },
    async keys(ns) { try { return (await fs.promises.readdir(path.join(dir, enc(ns)))).filter((n) => n.endsWith(".json")).map((n) => decodeURIComponent(n.slice(0, -5))); } catch (e) { if (e.code === "ENOENT") return []; throw e; } },
  };
};
const redisUrl = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL, redisTok = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, "data"));
let push = null;
try { push = (await import("web-push")).default; } catch {}
configure({ push, storage: redisUrl && redisTok ? restStorage(redisUrl, redisTok) : fileStorage(DATA_DIR) });

/* ---------- static files ---------- */
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".webmanifest": "application/manifest+json" };
const SECURITY = { "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin", "x-frame-options": "DENY" };
const CLEAN = { "/admin": "/admin.html" };   // friendly URL: yourdomain.com/admin

async function serveStatic(req, res, pathname) {
  pathname = CLEAN[pathname.replace(/\/+$/, "") || "/"] || pathname;
  if (pathname.endsWith("/")) pathname += "index.html";
  let file = path.normalize(path.join(PUBLIC, decodeURIComponent(pathname)));
  if (!file.startsWith(PUBLIC + path.sep)) { res.writeHead(403); return res.end("Forbidden"); }
  let st = await fs.promises.stat(file).catch(() => null);
  if (st && st.isDirectory()) { file = path.join(file, "index.html"); st = await fs.promises.stat(file).catch(() => null); }
  if (!st) { res.writeHead(404, { "content-type": "text/plain" }); return res.end("Not found"); }
  const name = path.basename(file), ext = path.extname(file).toLowerCase();
  const headers = { ...SECURITY, "content-type": name === "manifest.json" ? "application/manifest+json" : TYPES[ext] || "application/octet-stream", "content-length": st.size,
    "cache-control": name === "sw.js" || name === "manifest.json" || ext === ".html" ? "no-cache" : "public, max-age=3600" };
  if (name === "web-app-origin-association") headers["content-type"] = "application/json";
  res.writeHead(200, headers);
  if (req.method === "HEAD") return res.end();
  fs.createReadStream(file).pipe(res);
}

/* ---------- http server ---------- */
const server = http.createServer(async (req, res) => {
  try {
    const proto = req.headers["x-forwarded-proto"] || "http", url = new URL(req.url, `${proto}://${req.headers.host || "localhost"}`);
    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > 2e6) { res.writeHead(413); return res.end("Too large"); } chunks.push(c); }
      const r = await handle(new Request(url, { method: req.method, headers: req.headers, body: ["GET", "HEAD"].includes(req.method) ? undefined : Buffer.concat(chunks) }));
      res.writeHead(r.status, { ...Object.fromEntries(r.headers), ...SECURITY });
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    if (!["GET", "HEAD"].includes(req.method)) { res.writeHead(405); return res.end("Method not allowed"); }
    await serveStatic(req, res, url.pathname);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Server error" }));
  }
});
server.listen(PORT, () => console.log(`KoboDesk running on port ${PORT}. Data: ${redisUrl ? "Redis" : DATA_DIR}. Admin portal: /admin`));

/* ---------- daily reminder at 17:30 UTC (6:30 PM Nigeria). Skip with DISABLE_CRON=1 if you call /api/cron/reminders yourself ---------- */
if (process.env.DISABLE_CRON !== "1") {
  let last = "";
  setInterval(async () => {
    const d = new Date(), key = d.toISOString().slice(0, 10);
    if (d.getUTCHours() === 17 && d.getUTCMinutes() === 30 && last !== key) {
      last = key;
      try { console.log("reminders", await runReminders()); } catch (e) { console.error("reminders failed", e); }
    }
  }, 30000).unref();
}
for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => server.close(() => process.exit(0)));
