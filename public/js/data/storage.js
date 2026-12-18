/* ==========================================================================
   Tempo — formato de la base: normalizar, leer y guardar en el servidor
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const C = App.Schedule;

  const DB_VERSION = 2;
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
      entries: [],
      blocks: [],
      recurring: null, // null: aún no se configuraron tareas repetidas
      activeTimer: null,
      library: { general: [], specific: [], tags: [] },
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

  function normalizeThemeName(value) {
    return cleanText(value, 80);
  }

  function normalizeThemeList(raw) {
    return Array.isArray(raw) ? U.uniqueNames(raw, { clean: normalizeThemeName, max: MAX_THEMES }) : [];
  }

  function normalizeDB(raw) {
    const base = emptyDB();

    if (!isObject(raw)) return base;

    const blocks = (Array.isArray(raw.blocks) ? raw.blocks : [])
      .map((block) => normalizeBlock(block, base.createdAt))
      .filter(Boolean);
    const entries = (Array.isArray(raw.entries) ? raw.entries : [])
      .map((entry) => normalizeEntry(entry, base.createdAt))
      .filter(Boolean);
    const normalizedEntries = C.rebuild(entries, blocks)
      .sort((a, b) => {
        const byDate = b.date.localeCompare(a.date);
        if (byDate) return byDate;
        const byStart = b.start.localeCompare(a.start);
        if (byStart) return byStart;
        return b.createdAt.localeCompare(a.createdAt);
      });

    const rawLibrary = isObject(raw.library) ? raw.library : {};

    return {
      version: DB_VERSION,
      entries: normalizedEntries,
      blocks,
      recurring: Array.isArray(raw.recurring)
        ? raw.recurring.map((item) => normalizeRecurring(item, base.createdAt)).filter(Boolean)
        : null,
      activeTimer: normalizeActiveTimer(raw.activeTimer),
      library: {
        general: normalizeThemeList(rawLibrary.general),
        specific: normalizeThemeList(rawLibrary.specific),
        tags: normalizeThemeList(rawLibrary.tags),
      },
      createdAt: typeof raw.createdAt === "string" ? raw.createdAt : base.createdAt,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : base.updatedAt,
    };
  }

  async function load() {
    try {
      const res = await fetch(API_URL, { headers: { Accept: "application/json" }, cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const raw = await res.json();
      available = true;
      return normalizeDB(raw);
    } catch (error) {
      available = false;
      console.warn("Tempo: no se pudo cargar desde el servidor.", error);
      return emptyDB();
    }
  }

  async function save(db) {
    try {
      const res = await fetch(API_URL, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(db),
      });
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try {
          const data = await res.json();
          if (data && data.error) msg = data.error;
        } catch {}
        throw new Error(msg);
      }
      available = true;
      return { ok: true };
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
    if (isObject(parsed) && !Array.isArray(parsed.entries)) {
      if (Array.isArray(parsed.items)) source = { ...parsed, entries: parsed.items };
      else if (Array.isArray(parsed.records)) source = { ...parsed, entries: parsed.records };
      else if (isObject(parsed.data)) source = parsed.data;
      else if (isObject(parsed.db)) source = parsed.db;
    }

    const db = normalizeDB(source);
    return db;
  }

  // Copia de la base solo con los registros entre dos fechas (incluidas).
  // Sin fechas va todo. La biblioteca va completa, con las etiquetas en uso.
  function sliceDB(db, period = {}) {
    const { from, to } = period;
    const inside = (item) => (!from || item.date >= from) && (!to || item.date <= to);
    const entries = db.entries.filter(inside);

    return {
      ...db,
      entries,
      blocks: db.blocks.filter(inside),
      activeTimer: from || to ? null : db.activeTimer,
      library: {
        ...db.library,
        tags: normalizeThemeList(
          (db.library.tags || []).concat(entries.flatMap((entry) => entry.tags || []))
        ),
      },
    };
  }

  App.Storage = {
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
    parseImport,
    sliceDB,
  };
})(window);
