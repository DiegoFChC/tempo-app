/* ==========================================================================
   Tempo — lectura de registros pegados como texto

   10/12/2026
   almuerzo 1pm
   8:00-8:20am | Tema general | Tema específico | Descripción | #Etiqueta
   8am-5pm* | Tema general | Tema específico | Descripción      (* = ajustable)
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const C = App.Schedule;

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

  function parseEntry(line) {
    const [time, ...fields] = line.split("|").map((part) => part.trim());

    if (time.startsWith("*")) return { error: "Pon el * después de las horas: 8am-5pm*" };

    const flexible = time.endsWith("*");
    const parts = time.replace(/\*$/, "").split(/\s*[-–—]\s*|\s+a\s+/);
    const range = parts.length === 2 ? C.parseRange(parts[0], parts[1]) : null;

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

  // Devuelve { items, problems: [{ line, message }] }.
  function parse(text, defaultDate) {
    const items = [];
    const problems = [];
    const lunches = new Map();
    let date = defaultDate;

    String(text || "").split(/\r?\n/).forEach((raw, index) => {
      const line = raw.trim().replace(/^[-•]\s+/, "");
      if (!line) return;

      const fail = (message) => problems.push({ line: index + 1, message });

      if (!line.includes("|")) {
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

    return { items, problems: problems.sort((a, b) => a.line - b.line) };
  }

  App.Paste = { parse };
})(window);
