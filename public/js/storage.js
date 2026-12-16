/* ==========================================================================
   Tempo — persistencia via backend (JSON en volumen Docker) + import/export
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const C = App.Schedule;

  const KEY = "tempo.db.v1";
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
    const list = Array.isArray(raw)
      ? raw
      : typeof raw === "string"
        ? raw.split(",")
        : [];
    const seen = new Set();
    const tags = [];
    for (const item of list) {
      const name = cleanText(item, 40);
      const key = name.toLocaleLowerCase("es");
      if (!key || seen.has(key)) continue;
      seen.add(key);
      tags.push(name);
      if (tags.length >= 12) break;
    }
    return tags;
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

  function themeKey(name) {
    return normalizeThemeName(name).toLocaleLowerCase("es");
  }

  function normalizeThemeList(raw) {
    if (!Array.isArray(raw)) return [];

    const seen = new Set();
    const list = [];

    for (const item of raw) {
      const name = normalizeThemeName(item);
      const key = themeKey(name);

      if (!key || seen.has(key)) continue;

      seen.add(key);
      list.push(name);

      if (list.length >= MAX_THEMES) break;
    }

    return list;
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

  function fileStamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}`;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.style.display = "none";
    document.body.append(anchor);
    anchor.click();
    setTimeout(() => {
      anchor.remove();
      URL.revokeObjectURL(url);
    }, 0);
  }

  function sortedEntriesForExport(db) {
    const entries = Array.isArray(db && db.entries) ? db.entries.slice() : [];
    return entries.sort((a, b) => {
      const byDate = String(a.date || "").localeCompare(String(b.date || ""));
      if (byDate) return byDate;
      const byStart = String(a.start || "").localeCompare(String(b.start || ""));
      if (byStart) return byStart;
      return String(a.createdAt || "").localeCompare(String(b.createdAt || ""));
    });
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

  function fileLabel(period = {}) {
    const { from, to } = period;
    if (!from && !to) return fileStamp();
    return from === to ? from : `${from}_a_${to}`;
  }

  function downloadJSON(db, period) {
    const payload = JSON.stringify(sliceDB(db, period), null, 2);
    const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
    downloadBlob(blob, `tempo-${fileLabel(period)}.json`);
  }

  function csvEscape(value) {
    const text = String(value ?? "");
    if (/[;"\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
  }

  function downloadCSV(db, period) {
    const rows = [
      ["Fecha", "Inicio", "Fin", "Duración", "Duración (horas)", "Tema general", "Tema específico", "Descripción", "Etiquetas"],
    ];

    for (const entry of sortedEntriesForExport(sliceDB(db, period))) {
      const end = U.endTime(entry.start, entry.durationSec) || "";
      const hours = (Number(entry.durationSec || 0) / 3600).toFixed(2).replace(".", ",");
      rows.push([
        entry.date || "",
        entry.start || "",
        end,
        U.formatDuration(entry.durationSec || 0),
        hours,
        entry.generalTheme || "",
        entry.specificTheme || "",
        entry.description || "",
        Array.isArray(entry.tags) ? entry.tags.join(", ") : "",
      ]);
    }

    // BOM + semicolon for Excel (ES locale friendly)
    const content = "\uFEFF" + rows.map((row) => row.map(csvEscape).join(";")).join("\r\n");
    const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
    downloadBlob(blob, `tempo-${fileLabel(period)}.csv`);
  }

  /* ---------- Minimal XLSX (no dependencies) ---------- */

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) {
      crc ^= bytes[i];
      for (let j = 0; j < 8; j++) {
        crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
      }
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  function strBytes(str) {
    return new TextEncoder().encode(str);
  }

  function concatBytes(chunks) {
    const total = chunks.reduce((sum, c) => sum + c.length, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }

  function u16(n) { return [n & 0xff, (n >> 8) & 0xff]; }
  function u32(n) { return [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >> 24) & 0xff]; }

  function makeZip(files) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const file of files) {
      const name = strBytes(file.name);
      const data = strBytes(file.data);
      const crc = crc32(data);
      const local = new Uint8Array([
        ...u32(0x04034b50), // local header sig
        ...u16(20),         // version
        ...u16(0),          // flags
        ...u16(0),          // method: store
        ...u16(0), ...u16(0), // mod time/date
        ...u32(crc),
        ...u32(data.length),
        ...u32(data.length),
        ...u16(name.length),
        ...u16(0),          // extra len
        ...name,
        ...data,
      ]);
      localParts.push(local);

      const central = new Uint8Array([
        ...u32(0x02014b50), // central header sig
        ...u16(20),         // version made by
        ...u16(20),         // version needed
        ...u16(0),          // flags
        ...u16(0),          // method
        ...u16(0), ...u16(0),
        ...u32(crc),
        ...u32(data.length),
        ...u32(data.length),
        ...u16(name.length),
        ...u16(0), ...u16(0), ...u16(0), ...u16(0),
        ...u32(0),          // external attrs
        ...u32(offset),
        ...name,
      ]);
      centralParts.push(central);
      offset += local.length;
    }

    const centralDir = concatBytes(centralParts);
    const eocd = new Uint8Array([
      ...u32(0x06054b50),
      ...u16(0), ...u16(0),
      ...u16(files.length),
      ...u16(files.length),
      ...u32(centralDir.length),
      ...u32(offset),
      ...u16(0),
    ]);

    return concatBytes([...localParts, centralDir, eocd]);
  }

  function xmlEscape(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/\"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  function cellRef(col, row) {
    let n = col + 1;
    let name = "";
    while (n > 0) {
      const rem = (n - 1) % 26;
      name = String.fromCharCode(65 + rem) + name;
      n = Math.floor((n - 1) / 26);
    }
    return name + String(row);
  }

  function downloadXLSX(db, period) {
    const header = ["Fecha", "Inicio", "Fin", "Duración", "Duración (horas)", "Tema general", "Tema específico", "Descripción", "Etiquetas"];
    const dataRows = sortedEntriesForExport(sliceDB(db, period)).map((entry) => {
      const end = U.endTime(entry.start, entry.durationSec) || "";
      const hours = Number((Number(entry.durationSec || 0) / 3600).toFixed(4));
      return [
        entry.date || "",
        entry.start || "",
        end,
        U.formatDuration(entry.durationSec || 0),
        hours,
        entry.generalTheme || "",
        entry.specificTheme || "",
        entry.description || "",
        Array.isArray(entry.tags) ? entry.tags.join(", ") : "",
      ];
    });

    const allRows = [header, ...dataRows];

    const sheetRows = allRows.map((row, rowIndex) => {
      const cells = row.map((value, colIndex) => {
        const ref = cellRef(colIndex, rowIndex + 1);
        if (typeof value === "number") {
          return `<c r="${ref}"><v>${value}</v></c>`;
        }
        return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEscape(value)}</t></is></c>`;
      }).join("");
      return `<row r="${rowIndex + 1}">${cells}</row>`;
    }).join("");

    const lastCol = cellRef(header.length - 1, 1).replace(/\d+$/, "");
    const lastRow = allRows.length;
    const dimension = `A1:${lastCol}${lastRow}`;

    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="${dimension}"/>
  <sheetViews><sheetView workbookViewId="0"/></sheetViews>
  <sheetFormatPr defaultRowHeight="15"/>
  <cols>
    <col min="1" max="1" width="12" customWidth="1"/>
    <col min="2" max="3" width="10" customWidth="1"/>
    <col min="4" max="4" width="12" customWidth="1"/>
    <col min="5" max="5" width="14" customWidth="1"/>
    <col min="6" max="7" width="22" customWidth="1"/>
    <col min="8" max="8" width="40" customWidth="1"/>
    <col min="9" max="9" width="28" customWidth="1"/>
  </cols>
  <sheetData>${sheetRows}</sheetData>
  <autoFilter ref="${dimension}"/>
</worksheet>`;

    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="Registro" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

    const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts>
  <fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>
</styleSheet>`;

    const xlsx = makeZip([
      { name: "[Content_Types].xml", data: contentTypes },
      { name: "_rels/.rels", data: rootRels },
      { name: "xl/workbook.xml", data: workbookXml },
      { name: "xl/_rels/workbook.xml.rels", data: workbookRels },
      { name: "xl/styles.xml", data: stylesXml },
      { name: "xl/worksheets/sheet1.xml", data: sheetXml },
    ]);

    const blob = new Blob([xlsx], {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });
    downloadBlob(blob, `tempo-${fileLabel(period)}.xlsx`);
  }

  function download(db) {
    downloadJSON(db);
  }

  App.Storage = {
    KEY,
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
    download,
    downloadJSON,
    downloadCSV,
    downloadXLSX,
  };
})(window);
