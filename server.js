"use strict";

const http = require("http");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const { randomUUID } = require("crypto");

const PORT = Number(process.env.PORT || 43871);
const DATA_PATH = process.env.DATA_PATH || path.join(__dirname, "data", "tempo.json");
const PUBLIC_DIR = path.join(__dirname, "public");
const MAX_BODY_BYTES = 8 * 1024 * 1024;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
};

function nowISO() {
  return new Date().toISOString();
}

function emptyDB() {
  return {
    version: 3,
    settings: { goalHours: null },
    themes: [],
    tags: [],
    records: [],
    recurring: null,
    activeTimer: null,
    createdAt: nowISO(),
    updatedAt: nowISO(),
  };
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function list(value) {
  return Array.isArray(value) ? value.filter(isObject) : [];
}

function isV3(raw) {
  return Number(raw.version) >= 3 || Array.isArray(raw.themes) || isObject(raw.settings);
}

// Solo revisa la forma; la app hace la normalización detallada.
// Un archivo viejo (versión 1 o 2) se entrega tal cual: la app lo migra.
function normalizeDB(raw) {
  const base = emptyDB();
  if (!isObject(raw)) return base;

  const common = {
    recurring: Array.isArray(raw.recurring) ? raw.recurring.filter(isObject) : null,
    activeTimer: isObject(raw.activeTimer) ? raw.activeTimer : null,
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : base.createdAt,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : base.updatedAt,
  };

  if (isV3(raw)) {
    return {
      version: 3,
      settings: isObject(raw.settings) ? raw.settings : { goalHours: null },
      themes: list(raw.themes),
      tags: list(raw.tags),
      records: list(raw.records),
      ...common,
    };
  }

  const library = isObject(raw.library) ? raw.library : {};
  return {
    version: Number(raw.version) || 1,
    entries: list(raw.entries),
    blocks: list(raw.blocks),
    library: {
      general: Array.isArray(library.general) ? library.general : [],
      specific: Array.isArray(library.specific) ? library.specific : [],
      tags: Array.isArray(library.tags) ? library.tags : [],
    },
    ...common,
  };
}

// La primera vez que se guarda en versión 3 sobre un archivo viejo, se deja
// una copia del viejo al lado (tempo.v2-backup.json), por si acaso.
async function backupLegacy(db) {
  if (db.version < 3) return;
  const backup = path.join(path.dirname(DATA_PATH), "tempo.v2-backup.json");
  try {
    const current = JSON.parse(await fsp.readFile(DATA_PATH, "utf8"));
    if (!isObject(current) || isV3(current)) return;
    await fsp.access(backup, fs.constants.F_OK).catch(() => fsp.copyFile(DATA_PATH, backup));
  } catch {}
}

async function ensureDataFile() {
  await fsp.mkdir(path.dirname(DATA_PATH), { recursive: true });
  try {
    await fsp.access(DATA_PATH, fs.constants.F_OK);
  } catch {
    await atomicWrite(DATA_PATH, JSON.stringify(emptyDB(), null, 2));
  }
}

async function readDB() {
  await ensureDataFile();
  try {
    const raw = await fsp.readFile(DATA_PATH, "utf8");
    return normalizeDB(JSON.parse(raw));
  } catch (error) {
    // If file is corrupt, preserve a backup and start fresh.
    const backup = `${DATA_PATH}.corrupt-${Date.now()}`;
    try {
      await fsp.copyFile(DATA_PATH, backup);
    } catch {}
    const fresh = emptyDB();
    await atomicWrite(DATA_PATH, JSON.stringify(fresh, null, 2));
    return fresh;
  }
}

async function atomicWrite(filePath, content) {
  const dir = path.dirname(filePath);
  const tmp = path.join(dir, `.${path.basename(filePath)}.${randomUUID()}.tmp`);
  await fsp.writeFile(tmp, content, "utf8");
  await fsp.rename(tmp, filePath);
}

function sendJSON(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function sendText(res, status, text) {
  res.writeHead(status, {
    "Content-Type": "text/plain; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store",
  });
  res.end(text);
}

async function readBody(req) {
  const chunks = [];
  let total = 0;

  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      const error = new Error("Payload too large");
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString("utf8");
}

function safeStaticPath(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const relative = decoded === "/" ? "/index.html" : decoded;
  const resolved = path.resolve(PUBLIC_DIR, `.${relative}`);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== PUBLIC_DIR) return null;
  return resolved;
}

// La página se arma por partes: cada línea <!-- include views/... --> se
// reemplaza por ese archivo de public/ (que a su vez puede incluir otros).
const INCLUDE = /^[ \t]*<!-- include ([\w./-]+) -->\n/m;

async function renderHTML(filePath, depth = 0) {
  if (depth > 5) throw new Error("Demasiados include anidados.");
  const parts = (await fsp.readFile(filePath, "utf8")).split(INCLUDE);

  // split deja en las posiciones impares las rutas incluidas.
  for (let i = 1; i < parts.length; i += 2) {
    const target = path.resolve(PUBLIC_DIR, parts[i]);
    if (!target.startsWith(PUBLIC_DIR + path.sep)) throw new Error(`Include fuera de public/: ${parts[i]}`);
    try {
      parts[i] = await renderHTML(target, depth + 1);
    } catch (error) {
      if (error.code === "ENOENT") throw new Error(`Falta la parte ${parts[i]}`);
      throw error;
    }
  }

  return parts.join("");
}

async function serveStatic(req, res) {
  const filePath = safeStaticPath(req.url || "/");
  if (!filePath) return sendText(res, 403, "Forbidden");

  let target = filePath;
  try {
    const stat = await fsp.stat(target);
    if (stat.isDirectory()) target = path.join(target, "index.html");
  } catch {
    return sendText(res, 404, "Not found");
  }

  const ext = path.extname(target).toLowerCase();
  if (ext === ".html") {
    try {
      await fsp.access(target, fs.constants.F_OK);
    } catch {
      return sendText(res, 404, "Not found");
    }
    try {
      const html = Buffer.from(await renderHTML(target), "utf8");
      res.writeHead(200, {
        "Content-Type": MIME[ext],
        "Content-Length": html.length,
        "Cache-Control": "no-store",
      });
      return res.end(html);
    } catch (error) {
      console.error("No se pudo armar la página:", error.message);
      return sendText(res, 500, `No se pudo armar la página: ${error.message}`);
    }
  }

  try {
    const data = await fsp.readFile(target);
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Content-Length": data.length,
      "Cache-Control": ext === ".html" ? "no-store" : "no-cache",
    });
    res.end(data);
  } catch {
    return sendText(res, 404, "Not found");
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  try {
    if (req.method === "GET" && url.pathname === "/api/health") {
      return sendJSON(res, 200, { ok: true });
    }

    if (req.method === "GET" && url.pathname === "/api/db") {
      const db = await readDB();
      return sendJSON(res, 200, db);
    }

    if (req.method === "PUT" && url.pathname === "/api/db") {
      const raw = await readBody(req);
      let parsed;
      try {
        parsed = JSON.parse(raw || "{}");
      } catch {
        return sendJSON(res, 400, { error: "JSON inválido." });
      }

      const db = normalizeDB(parsed);
      if (!db.updatedAt) db.updatedAt = nowISO();
      await ensureDataFile();
      await backupLegacy(db);
      await atomicWrite(DATA_PATH, JSON.stringify(db, null, 2));
      return sendJSON(res, 200, { ok: true, updatedAt: db.updatedAt });
    }

    if (url.pathname.startsWith("/api/")) {
      return sendJSON(res, 404, { error: "Not found" });
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      return sendText(res, 405, "Method not allowed");
    }

    return serveStatic(req, res);
  } catch (error) {
    const status = error.status || 500;
    return sendJSON(res, status, { error: error.message || "Server error" });
  }
});

module.exports = { renderHTML };

// Al importarlo (pruebas) no arranca el servidor.
if (require.main === module) startServer();

function startServer() {
  ensureDataFile()
    .then(() => {
      server.listen(PORT, "0.0.0.0", () => {
        console.log(`Tempo running on http://localhost:${PORT}`);
        console.log(`Data file: ${DATA_PATH}`);
      });
    })
    .catch((error) => {
      console.error("Failed to start server:", error);
      process.exit(1);
    });
}
