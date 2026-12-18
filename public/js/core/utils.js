/* ==========================================================================
   Tempo — utilidades (fechas, duraciones, formato, helpers)
   ========================================================================== */

(function (global) {
  "use strict";

  const App = (global.Tempo = global.Tempo || {});

  const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function capitalize(str) {
    if (!str) return "";
    return str.charAt(0).toUpperCase() + str.slice(1);
  }

  function isoDate(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function todayISO() {
    return isoDate(new Date());
  }

  function parseISO(value) {
    if (typeof value !== "string") return null;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return null;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const date = new Date(year, month - 1, day);

    if (
      date.getFullYear() !== year ||
      date.getMonth() !== month - 1 ||
      date.getDate() !== day
    ) {
      return null;
    }

    return date;
  }

  function isValidISODate(value) {
    return parseISO(value) !== null;
  }

  function addDays(iso, amount) {
    const date = parseISO(iso);
    if (!date) return iso;
    date.setDate(date.getDate() + amount);
    return isoDate(date);
  }

  function startOfWeekISO(fromISO) {
    const date = parseISO(fromISO || todayISO());
    if (!date) return todayISO();
    const offset = (date.getDay() + 6) % 7; // lunes = 0
    date.setDate(date.getDate() - offset);
    return isoDate(date);
  }

  function formatLongDate(iso) {
    const date = parseISO(iso);
    if (!date) return "";

    const options = { weekday: "long", day: "numeric", month: "long" };
    if (date.getFullYear() !== new Date().getFullYear()) {
      options.year = "numeric";
    }

    return capitalize(date.toLocaleDateString("es-ES", options));
  }

  function formatShortDate(iso) {
    const date = parseISO(iso);
    if (!date) return "";

    const day = date.getDate();
    const month = MONTHS_SHORT[date.getMonth()];
    const year = date.getFullYear() !== new Date().getFullYear() ? ` ${date.getFullYear()}` : "";
    return `${day} ${month}${year}`;
  }

  function dayInfo(iso) {
    const today = todayISO();

    if (iso === today) {
      return { title: "Hoy", subtitle: formatLongDate(iso) };
    }

    if (iso === addDays(today, -1)) {
      return { title: "Ayer", subtitle: formatLongDate(iso) };
    }

    const date = parseISO(iso);
    if (!date) {
      return { title: iso, subtitle: "" };
    }

    return {
      title: capitalize(date.toLocaleDateString("es-ES", { weekday: "long" })),
      subtitle: formatShortDate(iso),
    };
  }

  function formatDuration(seconds) {
    const total = Math.max(0, Math.round(Number(seconds) || 0));

    // Sesiones muy cortas (típicas del cronómetro): muestra segundos.
    if (total > 0 && total < 60) return `${total} s`;

    const mins = Math.round(total / 60);
    const hours = Math.floor(mins / 60);
    const rest = mins % 60;

    if (hours && rest) return `${hours} h ${rest} min`;
    if (hours) return `${hours} h`;
    return `${rest} min`;
  }

  function formatTimer(seconds) {
    const total = Math.max(0, Math.floor(Number(seconds)));
    const hours = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    return `${pad2(hours)}:${pad2(mins)}:${pad2(secs)}`;
  }

  function timeToMinutes(value) {
    if (typeof value !== "string") return null;
    const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
    if (!match) return null;

    const hours = Number(match[1]);
    const mins = Number(match[2]);
    if (hours > 23 || mins > 59) return null;

    return hours * 60 + mins;
  }

  function minutesToTime(minutes) {
    const normalized = ((Math.round(Number(minutes)) % 1440) + 1440) % 1440;
    return `${pad2(Math.floor(normalized / 60))}:${pad2(normalized % 60)}`;
  }

  function endTime(start, durationSec) {
    const startMins = timeToMinutes(start);
    if (startMins === null) return "—";
    const minutes = Math.max(1, Math.round(Number(durationSec) / 60));
    return minutesToTime(startMins + minutes);
  }

  function currentTime() {
    const now = new Date();
    return `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
  }

  function roundedCurrentTime(stepMinutes) {
    const step = stepMinutes || 5;
    const now = new Date();
    const mins = Math.floor((now.getHours() * 60 + now.getMinutes()) / step) * step;
    return minutesToTime(mins);
  }

  function sumDurations(entries) {
    return (entries || []).reduce((total, entry) => total + (Number(entry.durationSec) || 0), 0);
  }

  function hueFromString(value) {
    const str = String(value || "");
    if (!str) return 225;

    let hash = 0;
    for (let i = 0; i < str.length; i += 1) {
      hash = (hash * 31 + str.charCodeAt(i)) % 360;
    }
    return hash;
  }

  // "SCRUM-260": una etiqueta que es el número de un ticket.
  function isTicket(name) {
    return /^[a-z][a-z0-9]*-\d+$/i.test(name);
  }

  // Clave para comparar nombres: "PayComp " y "paycomp" son el mismo.
  function textKey(value) {
    return String(value == null ? "" : value).trim().toLocaleLowerCase("es");
  }

  // Nombres sin vacíos ni repetidos (según textKey), en su orden. skip: nombres que ya existen.
  function uniqueNames(list, { clean = (value) => String(value || "").trim(), max = Infinity, skip = [] } = {}) {
    const seen = new Set(skip.map(textKey));
    const names = [];

    for (const item of list || []) {
      if (names.length >= max) break;
      const name = clean(item);
      const key = textKey(name);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      names.push(name);
    }

    return names;
  }

  // "Jira, Backend" → ["Jira", "Backend"]
  function splitList(text) {
    return String(text || "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
  }

  function escapeHTML(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (character) => {
      switch (character) {
        case "&":
          return "&amp;";
        case "<":
          return "&lt;";
        case ">":
          return "&gt;";
        case '"':
          return "&quot;";
        case "'":
          return "&#39;";
        default:
          return character;
      }
    });
  }

  function uid() {
    if (global.crypto && typeof global.crypto.randomUUID === "function") {
      return global.crypto.randomUUID();
    }
    return `id-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function pluralize(count, singular, plural) {
    return `${count} ${count === 1 ? singular : plural}`;
  }

  App.Utils = {
    pad2,
    capitalize,
    isoDate,
    todayISO,
    parseISO,
    isValidISODate,
    addDays,
    startOfWeekISO,
    formatLongDate,
    formatShortDate,
    dayInfo,
    formatDuration,
    formatTimer,
    timeToMinutes,
    minutesToTime,
    endTime,
    currentTime,
    roundedCurrentTime,
    sumDurations,
    hueFromString,
    isTicket,
    textKey,
    uniqueNames,
    splitList,
    escapeHTML,
    uid,
    clamp,
    pluralize,
  };
})(window);
