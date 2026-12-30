/* ==========================================================================
   Tempo — formato de la base: normalizar, leer y guardar en el servidor
   ========================================================================== */

import { Schedule as C } from "../core/schedule.js";
import { Utils as U } from "../core/utils.js";
import { Days } from "./days.js";
import { Registry } from "./registry.js";

const DB_VERSION = 3;
const MAX_DURATION = 24 * 60 * 60;
const MAX_THEMES = 200;
const API_URL = "/api/db";

let available = true;

function nowISO() {
  return new Date().toISOString();
}

function emptyDB() {
  return {
    version: DB_VERSION,
    settings: { goalHours: null },
    registry: Registry.empty(),
    entries: [],
    blocks: [],
    recurring: null, // null: aún no se configuraron tareas repetidas
    days: [], // marcas de día: jornada parcial, no laborable, horas extra
    activeTimer: null,
    createdAt: nowISO(),
    updatedAt: nowISO(),
  };
}

function isAvailable() {
  return available;
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function cleanText(value, max = 500) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

function cleanRawText(value, max = 500) {
  return String(value || "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .slice(0, max);
}

function normalizeTime(value) {
  if (typeof value !== "string") return "";
  const m = value.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
  if (!m) return "";
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1439) return "";
  return U.minutesToTime(minutes);
}

function normalizeTags(raw) {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(",") : [];
  return U.uniqueNames(list, { clean: (item) => cleanText(item, 40), max: 12 });
}

function normalizeEntry(raw, fallbackNow) {
  if (!isObject(raw)) return null;

  const fallback = fallbackNow || nowISO();
  const createdAt = typeof raw.createdAt === "string" ? raw.createdAt : fallback;
  const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : createdAt;
  const start = normalizeTime(raw.start);
  const date = U.isValidISODate(raw.date) ? raw.date : U.todayISO();

  let durationSec = Math.round(Number(raw.durationSec));

  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    const end = normalizeTime(raw.end);
    const startMin = U.timeToMinutes(start);
    const endMin = U.timeToMinutes(end);

    if (startMin !== null && endMin !== null && endMin > startMin) {
      durationSec = (endMin - startMin) * 60;
    } else {
      return null;
    }
  }

  durationSec = Math.max(60, Math.min(MAX_DURATION, durationSec));

  const fixedStart = start || "00:00";
  const fixedDate = U.isValidISODate(date) ? date : U.todayISO();

  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : U.uid(),
    date: fixedDate,
    start: fixedStart,
    durationSec,
    generalTheme: cleanText(raw.generalTheme, 80),
    specificTheme: cleanText(raw.specificTheme, 80),
    description: cleanRawText(raw.description, 500),
    tags: normalizeTags(raw.tags),
    createdAt,
    updatedAt,
    ...(typeof raw.blockId === "string" && raw.blockId ? { blockId: raw.blockId } : {}),
  };
}

function normalizeBlock(raw, fallbackNow) {
  if (!isObject(raw) || !U.isValidISODate(raw.date)) return null;

  const start = normalizeTime(raw.start);
  const end = normalizeTime(raw.end);
  if (!start || !end || end <= start) return null;

  const createdAt = typeof raw.createdAt === "string" ? raw.createdAt : fallbackNow || nowISO();

  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : U.uid(),
    date: raw.date,
    start,
    end,
    lunch: raw.lunch === "none" ? "none" : normalizeTime(raw.lunch) || "auto",
    generalTheme: cleanText(raw.generalTheme, 80),
    specificTheme: cleanText(raw.specificTheme, 80),
    description: cleanRawText(raw.description, 500),
    tags: normalizeTags(raw.tags),
    createdAt,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : createdAt,
  };
}

// Tarea que se repite: lo mismo que una entrada, sin fecha y con nombre.
function normalizeRecurring(raw, fallbackNow) {
  if (!isObject(raw)) return null;

  const start = normalizeTime(raw.start);
  const end = normalizeTime(raw.end);
  const name = cleanText(raw.name, 40);
  if (!name || !start || !end || end <= start) return null;

  const createdAt = typeof raw.createdAt === "string" ? raw.createdAt : fallbackNow || nowISO();

  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : U.uid(),
    name,
    start,
    end,
    generalTheme: cleanText(raw.generalTheme, 80),
    specificTheme: cleanText(raw.specificTheme, 80),
    description: cleanRawText(raw.description, 500),
    tags: normalizeTags(raw.tags),
    createdAt,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : createdAt,
  };
}

function normalizeActiveTimer(raw) {
  if (!isObject(raw)) return null;
  if (typeof raw.startedAt !== "string") return null;

  const startedAt = new Date(raw.startedAt);
  if (!Number.isFinite(startedAt.getTime())) return null;

  return {
    id: typeof raw.id === "string" && raw.id ? raw.id : U.uid(),
    startedAt: startedAt.toISOString(),
    generalTheme: cleanText(raw.generalTheme, 80),
    specificTheme: cleanText(raw.specificTheme, 80),
    description: cleanRawText(raw.description, 500),
    tags: normalizeTags(raw.tags),
  };
}

function isoOr(value, fallback) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : fallback;
}

function sortEntries(entries) {
  return entries.sort((a, b) => {
    const byDate = b.date.localeCompare(a.date);
    if (byDate) return byDate;
    const byStart = b.start.localeCompare(a.start);
    if (byStart) return byStart;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

function normalizeGoal(value) {
  const goal = Number(value);
  return Number.isFinite(goal) && goal > 0 && goal <= 24 ? goal : null;
}

// Arma la base en memoria con registros que ya traen nombres y la deja al día.
function build(raw, base, registry, records) {
  const blocks = records.blocks.map((block) => normalizeBlock(block, base.createdAt)).filter(Boolean);
  const entries = records.entries.map((entry) => normalizeEntry(entry, base.createdAt)).filter(Boolean);
  const settings = isObject(raw.settings) ? raw.settings : {};

  const db = {
    version: DB_VERSION,
    settings: { goalHours: normalizeGoal(settings.goalHours) },
    registry,
    entries: sortEntries(C.rebuild(entries, blocks)),
    blocks,
    recurring: Array.isArray(records.recurring)
      ? records.recurring.map((item) => normalizeRecurring(item, base.createdAt)).filter(Boolean)
      : null,
    days: Days.normalizeList(raw.days, base.createdAt),
    activeTimer: normalizeActiveTimer(records.activeTimer),
    createdAt: isoOr(raw.createdAt, base.createdAt),
    updatedAt: isoOr(raw.updatedAt, base.updatedAt),
  };

  return Registry.sync(db);
}

// Versión 1 y 2: los nombres van escritos en cada registro y la biblioteca
// es una lista de nombres. Se migra sola al leerla.
function legacyToMemory(raw, base) {
  const library = isObject(raw.library) ? raw.library : {};
  const stamp = isoOr(raw.updatedAt, base.updatedAt);
  const registry = Registry.empty();

  for (const type of Registry.TYPES) {
    const names = Array.isArray(library[type])
      ? U.uniqueNames(library[type], { clean: Registry.clean, max: MAX_THEMES })
      : [];
    registry[type] = names.map((name) => Registry.create(name, true, stamp));
  }

  return build(raw, base, registry, {
    entries: Array.isArray(raw.entries) ? raw.entries : [],
    blocks: Array.isArray(raw.blocks) ? raw.blocks : [],
    recurring: raw.recurring,
    activeTimer: raw.activeTimer,
  });
}

function readRegistryItem(raw, stamp) {
  if (!isObject(raw) || typeof raw.id !== "string" || !raw.id) return null;
  const name = Registry.clean(raw.name);
  if (!name) return null;
  const saved = raw.saved === true;
  return {
    id: raw.id,
    name,
    saved,
    updatedAt: isoOr(raw.updatedAt, stamp),
    ...(raw.removed === true && !saved ? { removed: true } : {}),
  };
}

// Versión 3: temas y etiquetas una sola vez, los registros apuntan a su id.
function fileToMemory(raw, base) {
  const stamp = isoOr(raw.updatedAt, base.updatedAt);
  const registry = Registry.empty();
  const names = { general: new Map(), specific: new Map(), tags: new Map() };

  const add = (type, rawItem) => {
    const item = readRegistryItem(rawItem, stamp);
    if (!item || names[type].has(item.id)) return;
    // Dos ids con el mismo nombre: queda uno y el otro apunta a él.
    const twin = registry[type].find((other) => U.textKey(other.name) === U.textKey(item.name));
    if (twin) {
      twin.saved = twin.saved || item.saved;
    } else {
      if (item.saved && registry[type].filter((other) => other.saved).length >= MAX_THEMES) item.saved = false;
      registry[type].push(item);
    }
    names[type].set(item.id, (twin || item).name);
  };

  for (const theme of Array.isArray(raw.themes) ? raw.themes : []) {
    if (isObject(theme) && (theme.type === "general" || theme.type === "specific")) add(theme.type, theme);
  }
  for (const tag of Array.isArray(raw.tags) ? raw.tags : []) add("tags", tag);

  const named = (record) => {
    if (!isObject(record)) return null;
    const { generalId, specificId, tagIds, ...rest } = record;
    return {
      ...rest,
      generalTheme: names.general.get(generalId) || "",
      specificTheme: names.specific.get(specificId) || "",
      tags: (Array.isArray(tagIds) ? tagIds : []).map((id) => names.tags.get(id)).filter(Boolean),
    };
  };

  const records = (Array.isArray(raw.records) ? raw.records : []).map(named).filter(Boolean);
  const entries = records
    .filter((record) => record.kind !== "block")
    .map(({ kind, ...entry }) => ({ ...entry, durationSec: secondsBetween(entry.start, entry.end) }));
  const blocks = records.filter((record) => record.kind === "block").map(({ kind, ...block }) => block);

  return build(raw, base, registry, {
    entries,
    blocks,
    recurring: Array.isArray(raw.recurring) ? raw.recurring.map(named) : null,
    activeTimer: named(raw.activeTimer),
  });
}

function isV3(raw) {
  return isObject(raw) && (Number(raw.version) >= 3 || Array.isArray(raw.themes) || isObject(raw.settings));
}

function normalizeDB(raw) {
  const base = emptyDB();
  if (!isObject(raw)) return base;
  return isV3(raw) ? fileToMemory(raw, base) : legacyToMemory(raw, base);
}

function toSeconds(value) {
  const m = typeof value === "string" && value.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0) : null;
}

// Fin menor o igual al inicio: termina al día siguiente.
function secondsBetween(start, end) {
  const a = toSeconds(start);
  const b = toSeconds(end);
  if (a === null || b === null) return NaN;
  return b > a ? b - a : b + 86400 - a;
}

function endOf(start, durationSec) {
  const total = ((toSeconds(start) || 0) + durationSec) % 86400;
  const time = U.minutesToTime(Math.floor(total / 60));
  return total % 60 ? `${time}:${U.pad2(total % 60)}` : time;
}

// La base en memoria, como se guarda en el archivo (versión 3).
function toFile(source) {
  const db = Registry.sync(JSON.parse(JSON.stringify(source)));
  const ids = {};
  for (const type of Registry.TYPES) {
    ids[type] = new Map(db.registry[type].map((item) => [U.textKey(item.name), item.id]));
  }

  // Cambia los nombres por ids; el resto de campos queda igual y en orden.
  const refs = ({ generalTheme, specificTheme, description, tags, createdAt, updatedAt, ...rest }) => ({
    ...rest,
    generalId: ids.general.get(U.textKey(generalTheme)) || null,
    specificId: ids.specific.get(U.textKey(specificTheme)) || null,
    description,
    tagIds: (tags || []).map((tag) => ids.tags.get(U.textKey(tag))).filter(Boolean),
    ...(createdAt ? { createdAt } : {}),
    ...(updatedAt ? { updatedAt } : {}),
  });

  const entries = db.entries
    .filter(C.isFixed)
    .map(({ id, date, start, durationSec, ...entry }) =>
      refs({ id, kind: "entry", date, start, end: endOf(start, durationSec), ...entry })
    );
  const blocks = db.blocks.map(({ id, ...block }) => refs({ id, kind: "block", ...block }));
  const order = (a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start);
  const item = (type) => ({ id, name, saved, updatedAt, removed }) => ({
    id,
    ...(type ? { type } : {}),
    name,
    saved,
    ...(removed ? { removed } : {}),
    updatedAt,
  });

  return {
    version: DB_VERSION,
    settings: { goalHours: db.settings ? db.settings.goalHours : null },
    themes: db.registry.general.map(item("general")).concat(db.registry.specific.map(item("specific"))),
    tags: db.registry.tags.map(item()),
    records: entries.concat(blocks).sort(order),
    recurring: db.recurring ? db.recurring.map(refs) : null,
    days: (db.days || []).map((day) => ({ ...day, overtime: day.overtime.map((item) => ({ ...item })) })),
    activeTimer: db.activeTimer ? refs(db.activeTimer) : null,
    createdAt: db.createdAt,
    updatedAt: db.updatedAt,
  };
}

// Devuelve { ok, db, etag }. etag identifica la versión leída: hay que
// mandarla al guardar. Sin servidor, db es una base vacía y ok es false.
// Con known (un etag), si nada cambió responde { ok, unchanged } sin descargar.
async function load(known) {
  try {
    const headers = { Accept: "application/json", ...(known ? { "If-None-Match": known } : {}) };
    const res = await fetch(API_URL, { headers, cache: "no-store" });
    if (known && res.status === 304) {
      available = true;
      return { ok: true, unchanged: true };
    }
    if (!res.ok) throw new Error(await errorMessage(res));
    const raw = await res.json();
    available = true;
    return { ok: true, db: normalizeDB(raw), etag: etagOf(res) };
  } catch (error) {
    available = false;
    console.warn("Tempo: no se pudo cargar desde el servidor.", error);
    return { ok: false, db: emptyDB(), etag: null };
  }
}

function etagOf(res) {
  return (res.headers && res.headers.get("ETag")) || "";
}

async function errorMessage(res) {
  try {
    const data = await res.json();
    if (data && data.error) return data.error;
  } catch {}
  return `HTTP ${res.status}`;
}

// file: la base en formato de archivo (toFile). Si otra pestaña guardó
// después de etag, no se escribe nada y responde reason: "conflict".
async function save(file, etag) {
  try {
    const res = await fetch(API_URL, {
      method: "PUT",
      headers: { "Content-Type": "application/json", "If-Match": etag },
      body: JSON.stringify(file),
    });
    if (res.status === 409) return { ok: false, reason: "conflict" };
    if (!res.ok) throw new Error(await errorMessage(res));
    available = true;
    return { ok: true, etag: etagOf(res) };
  } catch (error) {
    available = false;
    console.warn("Tempo: no se pudo guardar en el servidor.", error);
    return { ok: false, error, reason: "network" };
  }
}

function parseImport(text) {
  let parsed;

  try {
    parsed = JSON.parse(String(text || "").replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new Error("El archivo no es un JSON válido.");
  }

  let source = parsed;
  if (Array.isArray(parsed)) source = { entries: parsed };
  if (isObject(parsed) && !isV3(parsed) && !Array.isArray(parsed.entries)) {
    if (Array.isArray(parsed.items)) source = { ...parsed, entries: parsed.items };
    else if (Array.isArray(parsed.records)) source = { ...parsed, entries: parsed.records };
    else if (isObject(parsed.data)) source = parsed.data;
    else if (isObject(parsed.db)) source = parsed.db;
  }

  const db = normalizeDB(source);
  return db;
}

// Copia de la base solo con los registros entre dos fechas (incluidas).
// Sin fechas va todo. La biblioteca va completa; lo no guardado, solo si se usa.
function sliceDB(db, period = {}) {
  const { from, to } = period;
  const inside = (item) => (!from || item.date >= from) && (!to || item.date <= to);
  const copy = JSON.parse(JSON.stringify(db));

  copy.entries = copy.entries.filter(inside);
  copy.blocks = copy.blocks.filter(inside);
  copy.days = (copy.days || []).filter(inside);
  if (from || to) copy.activeTimer = null;
  return Registry.sync(copy);
}

export const Storage = {
  DB_VERSION,
  MAX_THEMES,
  emptyDB,
  isAvailable,
  load,
  save,
  normalizeEntry,
  normalizeBlock,
  normalizeRecurring,
  normalizeTags,
  normalizeDB,
  toFile,
  parseImport,
  sliceDB,
};
