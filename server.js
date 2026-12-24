"use strict";

const http = require("http");
const fs = require("fs");
const fsp = require("fs/promises");
const path = require("path");
const { createHash, randomUUID } = require("crypto");

const PORT = Number(process.env.PORT || 43871);
// Solo se atiende a este equipo. Dentro de Docker hay que escuchar en todas las
// interfaces; ahí el acceso lo limita el puerto de docker-compose.yml.
const HOST = process.env.HOST || (fs.existsSync("/.dockerenv") ? "0.0.0.0" : "127.0.0.1");
const DATA_PATH = process.env.DATA_PATH || path.join(__dirname, "data", "tempo.json");
const BACKUP_DIR = path.join(path.dirname(DATA_PATH), "backups");
const BACKUPS_KEPT = 7;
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

// Antes del primer guardado de cada día copia los datos como estaban, y deja
// las últimas copias. Si falla, avisa en la consola pero no impide guardar.
async function backupDaily(raw) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  const name = `tempo-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;

  try {
    await fsp.mkdir(BACKUP_DIR, { recursive: true });
    const isBackup = (file) => /^tempo-\d{4}-\d{2}-\d{2}\.json$/.test(file);
    const existing = (await fsp.readdir(BACKUP_DIR)).filter(isBackup);
    if (existing.includes(name)) return;

    await atomicWrite(path.join(BACKUP_DIR, name), raw);
    const old = existing.concat(name).sort().slice(0, -BACKUPS_KEPT);
    for (const file of old) await fsp.rm(path.join(BACKUP_DIR, file), { force: true });
  } catch (error) {
    console.error("No se pudo hacer la copia diaria:", error);
  }
}

async function ensureDataFile() {
  await fsp.mkdir(path.dirname(DATA_PATH), { recursive: true });
  try {
    await fsp.access(DATA_PATH, fs.constants.F_OK);
  } catch (error) {
    // Solo se crea si no existe: con otro error el archivo puede estar ahí.
    if (error.code !== "ENOENT") throw error;
    await atomicWrite(DATA_PATH, JSON.stringify(emptyDB(), null, 2));
  }
}

function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

// Si no se puede leer, responde con error y no toca el archivo: puede ser un
// bloqueo pasajero, y reemplazarlo borraría los datos.
async function readDB() {
  let raw;
  try {
    await ensureDataFile();
    raw = await fsp.readFile(DATA_PATH, "utf8");
  } catch (error) {
    console.error("No se pudo leer el archivo de datos:", error);
    throw httpError(503, "No se pudo leer el archivo de datos. No se cambió nada; vuelve a intentar.");
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {}
  if (!isObject(parsed)) {
    console.error(`El archivo de datos está dañado: ${DATA_PATH}`);
    throw httpError(500, "El archivo de datos está dañado. No se cambió nada: repáralo o reemplázalo por un respaldo.");
  }
  return { db: normalizeDB(parsed), raw };
}

// Identifica el contenido exacto del archivo.
function etagOf(raw) {
  return `"${createHash("sha256").update(raw).digest("hex")}"`;
}

// Los guardados van de a uno: revisar la versión y escribir no se mezclan.
let writing = Promise.resolve();

function saveDB(db, expected) {
  const result = writing.then(async () => {
    const { raw } = await readDB();
    const content = JSON.stringify(db, null, 2);
    // Un reintento de algo que ya quedó guardado también está bien.
    if (content !== raw) {
      if (expected !== etagOf(raw)) {
        throw httpError(409, "Los datos cambiaron desde otra pestaña o dispositivo.");
      }
      await backupLegacy(db);
      await backupDaily(raw);
      await atomicWrite(DATA_PATH, content);
    }
    return etagOf(content);
  });
  writing = result.catch(() => {});
  return result;
}

async function atomicWrite(filePath, content) {
  const dir = path.dirname(filePath);
  const tmp = path.join(dir, `.${path.basename(filePath)}.${randomUUID()}.tmp`);
  await fsp.writeFile(tmp, content, "utf8");
  await fsp.rename(tmp, filePath);
}

function sendJSON(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...headers,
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
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath.split("?")[0]);
  } catch {
    throw httpError(400, "Dirección no válida.");
  }
  const relative = decoded === "/" ? "/index.html" : decoded;
  const resolved = path.resolve(PUBLIC_DIR, `.${relative}`);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== PUBLIC_DIR) return null;
  return resolved;
}

// La página se arma por partes: cada línea <!-- include views/... --> se
// reemplaza por ese archivo de public/ (que a su vez puede incluir otros).
// En Windows git puede dejar los archivos con finales de línea \r\n.
const INCLUDE = /^[ \t]*<!-- include ([\w./-]+) -->\r?\n/m;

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
  try {
    const url = { pathname: (req.url || "/").split("?")[0] };

    if (req.method === "GET" && url.pathname === "/api/health") {
      return sendJSON(res, 200, { ok: true });
    }

    if (req.method === "GET" && url.pathname === "/api/db") {
      const { db, raw } = await readDB();
      return sendJSON(res, 200, db, { ETag: etagOf(raw) });
    }

    if (req.method === "PUT" && url.pathname === "/api/db") {
      const expected = req.headers["if-match"];
      if (!expected) {
        return sendJSON(res, 428, { error: "Falta If-Match con el ETag de GET /api/db. Recarga la página." });
      }

      const raw = await readBody(req);
      let parsed;
      try {
        parsed = JSON.parse(raw || "{}");
      } catch {
        return sendJSON(res, 400, { error: "JSON inválido." });
      }

      const db = normalizeDB(parsed);
      if (!db.updatedAt) db.updatedAt = nowISO();
      const etag = await saveDB(db, expected);
      return sendJSON(res, 200, { ok: true, updatedAt: db.updatedAt }, { ETag: etag });
    }

    if (url.pathname.startsWith("/api/")) {
      return sendJSON(res, 404, { error: "Not found" });
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      return sendText(res, 405, "Method not allowed");
    }

    // Con await, sus errores llegan al catch en vez de tumbar el servidor.
    return await serveStatic(req, res);
  } catch (error) {
    const status = error.status || 500;
    return sendJSON(res, status, { error: error.message || "Server error" });
  }
});

module.exports = { renderHTML, server };

// Al importarlo (pruebas) no arranca el servidor.
if (require.main === module) startServer();

function startServer() {
  ensureDataFile()
    .then(() => {
      server.listen(PORT, HOST, () => {
        console.log(`Tempo running on http://localhost:${PORT}`);
        console.log(`Data file: ${DATA_PATH}`);
      });
    })
    .catch((error) => {
      console.error("Failed to start server:", error);
      process.exit(1);
    });
}
