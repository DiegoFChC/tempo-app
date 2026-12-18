/* ==========================================================================
   Tempo — horas AM/PM y bloques ajustables

   Un bloque ajustable guarda su rango completo (p. ej. 8:00 a 17:00). Sus
   entradas son derivadas: rebuild() las recalcula a partir de los huecos que
   dejan el almuerzo y las entradas fijas, así que nunca se editan a mano.
   ========================================================================== */

(function (global) {
  "use strict";

  const App = (global.Tempo = global.Tempo || {});
  const U = App.Utils;

  const LUNCH_MINUTES = 60;
  // Orden de preferencia del almuerzo automático: 1:00 PM y, si está ocupada, 12:00 PM.
  const AUTO_LUNCH = [13 * 60, 12 * 60];

  /* ---------- Horas ---------- */

  // Acepta "8", "830", "8:30", "5pm", "5:30 p. m.", "15:00".
  // Sin AM/PM: de 1 a 6 es tarde; de 7 a 12, tal cual.
  function parseClock(text) {
    const value = String(text || "").toLowerCase().replace(/\s+/g, "");
    const match = /^(\d{1,2})(?:[:.]?(\d{2}))?(?:([ap])\.?(?:m\.?)?)?$/.exec(value);
    if (!match) return null;

    const hour = Number(match[1]);
    const mins = Number(match[2] || 0);
    const half = match[3] || "";
    if (hour > 23 || mins > 59) return null;

    if (hour === 0 || hour > 12) {
      if (half === "a" && hour > 12) return null;
      return { minutes: hour * 60 + mins, half: "", exact: true };
    }

    if (half) {
      return { minutes: ((hour % 12) + (half === "p" ? 12 : 0)) * 60 + mins, half, exact: true };
    }

    return { minutes: (hour <= 6 ? hour + 12 : hour) * 60 + mins, half: "", exact: false };
  }

  function parseTime(text) {
    const clock = parseClock(text);
    return clock ? U.minutesToTime(clock.minutes) : "";
  }

  function laterHalf(clock, startMinutes) {
    const later = clock.minutes + 720;
    return !clock.exact && clock.minutes <= startMinutes && later < 1440 ? later : clock.minutes;
  }

  // Hora de fin: si quedaría antes del inicio y no se indicó AM/PM, prueba la otra mitad.
  function parseEndTime(text, start) {
    const clock = parseClock(text);
    if (!clock) return "";
    const startMinutes = U.timeToMinutes(start);
    return U.minutesToTime(startMinutes === null ? clock.minutes : laterHalf(clock, startMinutes));
  }

  function parseRange(startText, endText) {
    const start = parseClock(startText);
    const end = parseClock(endText);
    if (!start || !end) return null;

    let from = start.minutes;

    if (!start.exact && end.exact) {
      // "8-9pm" hereda PM; "8-5pm" no, porque quedaría al revés.
      const base = start.minutes % 720;
      const inherited = base + (end.half === "p" ? 720 : 0);
      if (end.half && inherited < end.minutes) from = inherited;
      else if (from >= end.minutes) from = base;
    }

    const to = laterHalf(end, from);
    if (to <= from) return null;
    return { start: U.minutesToTime(from), end: U.minutesToTime(to) };
  }

  function formatTime(value) {
    const minutes = U.timeToMinutes(value);
    if (minutes === null) return String(value || "");
    const hour = Math.floor(minutes / 60);
    return `${hour % 12 || 12}:${U.pad2(minutes % 60)} ${hour < 12 ? "AM" : "PM"}`;
  }

  function formatRange(start, end) {
    return `${formatTime(start)} – ${formatTime(end)}`;
  }

  /* ---------- Bloques ---------- */

  function interval(entry) {
    const start = U.timeToMinutes(entry.start) || 0;
    const length = Math.max(1, Math.round(Number(entry.durationSec) / 60));
    return { start, end: Math.min(1440, start + length) };
  }

  function overlaps(a, b) {
    return a.start < b.end && b.start < a.end;
  }

  function lunchInterval(lunch, busy) {
    if (lunch === "none") return null;

    const at = (start) => ({ start, end: start + LUNCH_MINUTES });

    if (lunch === "auto") {
      const free = AUTO_LUNCH.find((start) => !busy.some((item) => overlaps(at(start), item)));
      return at(free === undefined ? AUTO_LUNCH[0] : free);
    }

    const start = U.timeToMinutes(lunch);
    return start === null ? null : at(start);
  }

  // Huecos libres del bloque, dadas las entradas fijas de su día.
  function plan(block, fixedEntries) {
    const busy = fixedEntries.filter((entry) => entry.date === block.date).map(interval);
    const range = { start: U.timeToMinutes(block.start), end: U.timeToMinutes(block.end) };
    const lunch = lunchInterval(block.lunch, busy);
    const cuts = (lunch ? busy.concat(lunch) : busy)
      .filter((item) => overlaps(item, range))
      .sort((a, b) => a.start - b.start);

    const segments = [];
    let cursor = range.start;

    for (const cut of cuts) {
      if (cut.start > cursor) segments.push({ start: cursor, end: cut.start });
      cursor = Math.max(cursor, cut.end);
    }
    if (cursor < range.end) segments.push({ start: cursor, end: range.end });

    return { segments, lunch: lunch && overlaps(lunch, range) ? lunch : null };
  }

  function isFixed(entry) {
    return !entry.blockId;
  }

  // Devuelve las entradas con las partes de cada bloque recalculadas.
  function rebuild(entries, blocks) {
    const ids = new Set(blocks.map((block) => block.id));
    const fixed = [];

    for (const entry of entries) {
      if (isFixed(entry)) {
        fixed.push(entry);
      } else if (!ids.has(entry.blockId)) {
        // Su bloque ya no existe: se conserva como entrada normal.
        const { blockId, ...rest } = entry;
        fixed.push(rest);
      }
    }

    const derived = blocks.flatMap((block) =>
      plan(block, fixed).segments.map((segment, index) => ({
        id: index ? `${block.id}:${index}` : block.id,
        blockId: block.id,
        date: block.date,
        start: U.minutesToTime(segment.start),
        durationSec: (segment.end - segment.start) * 60,
        generalTheme: block.generalTheme,
        specificTheme: block.specificTheme,
        description: block.description,
        tags: block.tags.slice(),
        createdAt: block.createdAt,
        updatedAt: block.updatedAt,
      }))
    );

    return fixed.concat(derived);
  }

  // Pares de entradas que se pisan. Se ignora 1 minuto: es redondeo del cronómetro.
  function conflicts(entries) {
    const byDate = new Map();
    for (const entry of entries) {
      if (!byDate.has(entry.date)) byDate.set(entry.date, []);
      byDate.get(entry.date).push({ entry, ...interval(entry) });
    }

    const pairs = [];
    for (const items of byDate.values()) {
      items.sort((a, b) => a.start - b.start);
      items.forEach((a, index) => {
        for (let i = index + 1; i < items.length && items[i].start < a.end; i += 1) {
          const b = items[i];
          if (Math.min(a.end, b.end) - b.start > 1) pairs.push([a.entry, b.entry]);
        }
      });
    }
    return pairs;
  }

  App.Schedule = {
    parseTime,
    parseEndTime,
    parseRange,
    formatTime,
    formatRange,
    plan,
    rebuild,
    conflicts,
    isFixed,
  };
})(window);
