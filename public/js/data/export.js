/* ==========================================================================
   Tempo — exportar: JSON, CSV y Excel (.xlsx sin dependencias)
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const Store = App.Storage;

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

  function fileLabel(period = {}) {
    const { from, to } = period;
    if (!from && !to) return fileStamp();
    return from === to ? from : `${from}_a_${to}`;
  }

  function downloadJSON(db, period) {
    const payload = JSON.stringify(Store.toFile(Store.sliceDB(db, period)), null, 2);
    const blob = new Blob([payload], { type: "application/json;charset=utf-8" });
    downloadBlob(blob, `tempo-${fileLabel(period)}.json`);
  }

  function csvEscape(value) {
    const text = String(value ?? "");
    if (/[;"\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
    return text;
  }

  const HEADER = ["Fecha", "Inicio", "Fin", "Duración", "Duración (horas)", "Tema general", "Tema específico", "Descripción", "Etiquetas"];

  // Una fila por entrada; hours da formato a las horas decimales.
  function tableRows(db, period, hours) {
    return sortedEntriesForExport(Store.sliceDB(db, period)).map((entry) => [
      entry.date || "",
      entry.start || "",
      U.endTime(entry.start, entry.durationSec) || "",
      U.formatDuration(entry.durationSec || 0),
      hours(Number(entry.durationSec || 0) / 3600),
      entry.generalTheme || "",
      entry.specificTheme || "",
      entry.description || "",
      Array.isArray(entry.tags) ? entry.tags.join(", ") : "",
    ]);
  }

  function downloadCSV(db, period) {
    const rows = [HEADER, ...tableRows(db, period, (value) => value.toFixed(2).replace(".", ","))];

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
    const header = HEADER;
    const allRows = [header, ...tableRows(db, period, (value) => Number(value.toFixed(4)))];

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

  App.Export = { downloadJSON, downloadCSV, downloadXLSX };
})(window);
