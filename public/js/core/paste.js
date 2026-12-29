/* ==========================================================================
   Tempo — lectura de registros pegados como texto

   10/12/2026
   almuerzo 1pm
   8:00-8:20am | Tema general | Tema específico | Descripción | #Etiqueta
   8am-5pm* | Tema general | Tema específico | Descripción      (* = ajustable)

   Marcas del día (sin |):
   extra 5pm-6pm: motivo         hora extra, con su rango y el motivo
   jornada 8am-12pm: motivo      solo se trabajó ese rato
   festivo: Navidad              no se trabajó (el motivo es opcional)
   ========================================================================== */

import { Schedule as C } from "./schedule.js";
import { Utils as U } from "./utils.js";

function parseDate(text) {
  const value = text.toLowerCase().replace(/^fecha\s*:?\s*/, "").trim();
  const today = U.todayISO();

  if (value === "hoy") return today;
  if (value === "ayer") return U.addDays(today, -1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;

  const match = /^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}|\d{2}))?$/.exec(value);
  if (!match) return null;

  const build = (year) => `${year}-${U.pad2(match[2])}-${U.pad2(match[1])}`;
  if (match[3]) return build(match[3].length === 2 ? `20${match[3]}` : match[3]);

  // Sin año: el actual, salvo que caiga muy en el futuro (diciembre visto desde enero).
  const year = Number(today.slice(0, 4));
  return build(year) > U.addDays(today, 180) ? build(year - 1) : build(year);
}

function parseLunch(text) {
  const value = text.replace(/^:/, "").trim().toLowerCase();
  if (!value || value === "auto") return "auto";
  if (value === "no" || value === "ninguno") return "none";
  return C.parseTime(value) || null;
}

function parseTags(text) {
  return text
    .split(/[#,]/)
    .map((tag) => tag.trim())
    .filter(Boolean);
}

function parseRangeText(text) {
  const parts = text.split(/\s*[-–—]\s*|\s+a\s+/);
  return parts.length === 2 ? C.parseRange(parts[0], parts[1]) : null;
}

// "extra 5pm-6pm: motivo", "jornada 8am-12pm: motivo", "festivo: Navidad".
// Devuelve { mark } o { error }; null si la línea no es una marca.
function parseDayMark(line) {
  const match = /^(extra|horas? extra|jornada|festivo|no laborable)\b\s*(.*)$/i.exec(line);
  if (!match) return null;

  const word = match[1].toLowerCase();
  // El motivo va después de los primeros dos puntos que no son de una hora (5:00pm).
  const [, head = "", reason = ""] = /^(.*?)(?::(?!\d)\s*(.*))?$/.exec(match[2].trim()) || [];
  const text = reason.trim();

  if (word === "festivo" || word === "no laborable") {
    return { mark: { kind: "off", reason: [head.trim(), text].filter(Boolean).join(": ") } };
  }

  const range = parseRangeText(head.trim());
  const example = word === "jornada" ? "jornada 8am-12pm: motivo" : "extra 5pm-6pm: motivo";
  if (!range) return { error: `No entiendo las horas de “${line.slice(0, 60)}”. Ejemplo: ${example}` };
  if (!text) return { error: `Falta el motivo después de los dos puntos. Ejemplo: ${example}` };

  return word === "jornada"
    ? { mark: { kind: "partial", ...range, reason: text } }
    : { mark: { overtime: [{ ...range, reason: text }] } };
}

function parseEntry(line) {
  const [time, ...fields] = line.split("|").map((part) => part.trim());

  if (time.startsWith("*")) return { error: "Pon el * después de las horas: 8am-5pm*" };

  const flexible = time.endsWith("*");
  const range = parseRangeText(time.replace(/\*$/, ""));

  if (!range) return { error: `No entiendo las horas “${time}”. Ejemplo: 8:00am-9:30am` };
  if (!fields[0]) return { error: "Falta el tema general." };

  const hasTags = fields.length > 2 && fields[fields.length - 1].startsWith("#");
  const tags = hasTags ? parseTags(fields.pop()) : [];
  const [generalTheme, specificTheme = "", ...description] = fields;

  return {
    item: {
      ...range,
      flexible,
      generalTheme,
      specificTheme,
      description: description.filter(Boolean).join(" | "),
      tags,
    },
  };
}

// Devuelve { items, days, problems: [{ line, message }] }.
// days: marcas del día, en el orden en que llegaron, cada una con su fecha.
function parse(text, defaultDate) {
  const items = [];
  const days = [];
  const problems = [];
  const lunches = new Map();
  let date = defaultDate;

  String(text || "").split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim().replace(/^[-•]\s+/, "");
    // Las IA suelen responder dentro de un bloque de código (```).
    if (!line || line.startsWith("```")) return;

    const fail = (message) => problems.push({ line: index + 1, message });

    if (!line.includes("|")) {
      const day = parseDayMark(line);
      if (day) {
        if (day.error) fail(day.error);
        else days.push({ ...day.mark, date, line: index + 1 });
        return;
      }

      const lunch = /^almuerzo\b(.*)$/i.exec(line);
      if (lunch) {
        const value = parseLunch(lunch[1]);
        if (value) lunches.set(date, { value, line: index + 1 });
        else fail("No entiendo la hora del almuerzo. Ejemplos: almuerzo 12pm, almuerzo no");
        return;
      }

      const parsed = parseDate(line);
      if (parsed && U.isValidISODate(parsed)) date = parsed;
      else fail(`No entiendo “${line.slice(0, 60)}”. Separa los datos con |`);
      return;
    }

    const { item, error } = parseEntry(line);
    if (error) fail(error);
    else items.push({ ...item, date });
  });

  for (const [day, lunch] of lunches) {
    if (!items.some((item) => item.flexible && item.date === day)) {
      problems.push({
        line: lunch.line,
        message: "El almuerzo solo se usa con un bloque ajustable (*) de esa fecha.",
      });
    }
  }

  for (const item of items) {
    if (item.flexible) item.lunch = lunches.has(item.date) ? lunches.get(item.date).value : "auto";
  }

  // Dos jornadas o dos “festivo” para la misma fecha: vale la última, pero se avisa.
  const kinds = new Map();
  for (const day of days) {
    if (!day.kind) continue;
    if (kinds.has(day.date)) {
      problems.push({ line: day.line, message: "Esa fecha ya tiene una jornada o un festivo más arriba." });
    }
    kinds.set(day.date, day);
  }

  return { items, days, problems: problems.sort((a, b) => a.line - b.line) };
}

export const Paste = { parse };
