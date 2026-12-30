/* ==========================================================================
   Tempo — marcas de día: jornada parcial, día no laborable y horas extra

   Cada marca es de una fecha (su id es la fecha):
   { id, date, kind, start, end, reason, overtime: [{ start, end, reason }], updatedAt }
   kind: "normal" (solo horas extra), "partial" (se trabajó de start a end)
   o "off" (no se trabajó: festivo, permiso...).
   ========================================================================== */

import { Utils as U } from "../core/utils.js";

const KINDS = ["normal", "partial", "off"];
const MAX_REASON = 500;

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function clean(text) {
  return String(text || "").replace(/\s+/g, " ").trim().slice(0, MAX_REASON);
}

function minutes(value) {
  return typeof value === "string" ? U.timeToMinutes(value) : null;
}

function isRange(start, end) {
  const from = minutes(start);
  const to = minutes(end);
  return from !== null && to !== null && to > from;
}

function rangeSeconds({ start, end }) {
  return (minutes(end) - minutes(start)) * 60;
}

function normalizeOvertime(raw) {
  if (!isObject(raw) || !isRange(raw.start, raw.end)) return null;
  return { start: raw.start, end: raw.end, reason: clean(raw.reason) };
}

// Devuelve la marca limpia, o null si no marca nada.
function normalize(raw, stamp) {
  if (!isObject(raw) || !U.isValidISODate(raw.date)) return null;

  let kind = KINDS.includes(raw.kind) ? raw.kind : "normal";
  if (kind === "partial" && !isRange(raw.start, raw.end)) kind = "normal";

  const overtime = (Array.isArray(raw.overtime) ? raw.overtime : [])
    .map(normalizeOvertime)
    .filter(Boolean)
    .sort((a, b) => a.start.localeCompare(b.start));
  const reason = kind === "normal" ? "" : clean(raw.reason);

  if (kind === "normal" && !overtime.length) return null;

  return {
    id: raw.date,
    date: raw.date,
    kind,
    ...(kind === "partial" ? { start: raw.start, end: raw.end } : {}),
    reason,
    overtime,
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : stamp,
  };
}

function normalizeList(list, stamp) {
  const byDate = new Map();
  for (const raw of Array.isArray(list) ? list : []) {
    const day = normalize(raw, stamp);
    if (day) byDate.set(day.date, day);
  }
  return Array.from(byDate.values()).sort((a, b) => a.date.localeCompare(b.date));
}

function find(db, date) {
  return (db.days || []).find((day) => day.date === date) || null;
}

function isWeekend(date) {
  const day = U.parseISO(date).getDay();
  return day === 0 || day === 6;
}

// Segundos que se esperaba trabajar ese día (sin contar las horas extra).
function expectedSeconds(db, date, goalHours) {
  const day = find(db, date);
  if (day && day.kind === "off") return 0;
  if (day && day.kind === "partial") return rangeSeconds(day);
  return isWeekend(date) ? 0 : Math.round(Number(goalHours || 0) * 3600);
}

function overtimeSeconds(day) {
  return day ? day.overtime.reduce((sum, item) => sum + rangeSeconds(item), 0) : 0;
}

function overtimeBetween(db, from, to) {
  return (db.days || [])
    .filter((day) => day.date >= from && day.date <= to)
    .reduce((sum, day) => sum + overtimeSeconds(day), 0);
}

// Problemas de una marca antes de guardarla: { field, message } o null.
function validate(day) {
  if (day.kind === "partial") {
    if (!isRange(day.start, day.end)) {
      return { field: "range", message: "Indica de qué hora a qué hora se trabajó (el fin después del inicio)." };
    }
    if (!clean(day.reason)) return { field: "reason", message: "Escribe por qué se trabajó solo ese rato." };
  }
  const list = day.overtime || [];
  for (const [index, item] of list.entries()) {
    if (!isRange(item.start, item.end)) {
      return { field: `overtime-${index}`, message: "Cada hora extra necesita inicio y fin (el fin después del inicio)." };
    }
    if (!clean(item.reason)) return { field: `overtime-${index}`, message: "Escribe el motivo de cada hora extra." };
  }
  const sorted = list.slice().sort((a, b) => a.start.localeCompare(b.start));
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start < sorted[i - 1].end) {
      return { field: "overtime", message: "Las horas extra del mismo día no se pueden cruzar." };
    }
  }
  return null;
}

// Pone (o quita, si no marca nada) la marca de una fecha. Devuelve la lista nueva.
function set(list, date, data, stamp) {
  const day = normalize({ ...data, date, updatedAt: stamp }, stamp);
  const rest = (list || []).filter((item) => item.date !== date);
  return (day ? rest.concat(day) : rest).sort((a, b) => a.date.localeCompare(b.date));
}

// Suma marcas sueltas (del texto pegado) a lo que ya tiene cada día.
// mark: { date, kind?, start?, end?, reason?, overtime? }
function applyMarks(list, marks, stamp) {
  let days = list || [];
  for (const mark of marks) {
    const current = days.find((day) => day.date === mark.date);
    const data = current ? { ...current } : { kind: "normal", overtime: [] };
    if (mark.kind) Object.assign(data, { kind: mark.kind, start: mark.start, end: mark.end, reason: mark.reason });
    if (mark.overtime) data.overtime = data.overtime.concat(mark.overtime);
    days = set(days, mark.date, data, stamp);
  }
  return days;
}

const KIND_LABEL = { normal: "Jornada normal", partial: "Jornada parcial", off: "No laborable" };

export const Days = {
  KINDS,
  KIND_LABEL,
  normalize,
  normalizeList,
  find,
  isWeekend,
  expectedSeconds,
  overtimeSeconds,
  overtimeBetween,
  rangeSeconds,
  validate,
  set,
  applyMarks,
};
