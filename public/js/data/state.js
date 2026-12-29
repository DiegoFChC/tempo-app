/* ==========================================================================
   Tempo — estado de la app: carga, guardado, deshacer y preferencias

   Las reglas viven en los módulos de data/ (registros, biblioteca, tareas
   repetidas, importación, consultas). Aquí se aplican al estado y se guarda.
   ========================================================================== */

import { Schedule as C } from "../core/schedule.js";
import { Utils as U } from "../core/utils.js";
import { Days } from "./days.js";
import { Importer as Imp } from "./importer.js";
import { Library as L } from "./library.js";
import { Merge } from "./merge.js";
import { Queries as Q } from "./queries.js";
import { Records as Rec } from "./records.js";
import { Recurring as Rep } from "./recurring.js";
import { Registry } from "./registry.js";
import { Storage as Store } from "./storage.js";

const RETRY_MS = 10000;
const GROUP_PREF_KEY = "tempo.groupSameDay";
// Antes la meta vivía en el navegador; ahora va en la base y se toma de
// ahí. Si la base no la tiene, se usa la del navegador (o 8).
const GOAL_PREF_KEY = "tempo.goalHours";

function loadGoalPref() {
  try {
    return Number(localStorage.getItem(GOAL_PREF_KEY)) || 8;
  } catch {
    return 8;
  }
}

function loadGroupPref() {
  try {
    return localStorage.getItem(GROUP_PREF_KEY) === "1";
  } catch {
    return false;
  }
}

const state = {
  db: Store.emptyDB(),
  filters: {
    query: "",
    general: "all",
    tag: "all",
    range: "today",
    from: "", // con range "custom"
    to: "",
  },
  groupSameDay: loadGroupPref(),
  goalHours: loadGoalPref(),
  expandedGroups: new Set(),
  lastSavedAt: null,
  storageAvailable: true,
};

const subscribers = new Set();

let revision = 0; // sube con cada cambio hecho aquí
let dirty = false; // hay cambios que el servidor aún no tiene
let flushing = null; // guardado en curso
let retryTimer = null;
let loaded = false;
let etag = ""; // versión del servidor de la que partimos
let base = null; // esa versión, en formato de archivo
let undoPoint = null;
// Guardados enviados sin respuesta: pudieron llegar aunque aquí se vea un error.
const attempts = new Map();

async function init() {
  if (flushing) await flushing;
  clearTimeout(retryTimer);
  dirty = false;
  const result = await Store.load();
  loaded = result.ok;
  adopt(result);
  // Sin servidor, lo que se registre se combinará con lo suyo al volver.
  if (!loaded) base = Store.toFile(state.db);
}

// Pasa a usar lo que hay en el servidor.
function adopt({ db, etag: version }) {
  state.db = db;
  etag = version;
  base = Store.toFile(db);
  attempts.clear();
  state.storageAvailable = Store.isAvailable();
  state.lastSavedAt = db.updatedAt ? new Date(db.updatedAt) : null;
  readGoal();
}

// La meta de la base; si no tiene, la del navegador queda en la base.
function readGoal() {
  if (!state.db.settings) state.db.settings = { goalHours: null };
  if (!state.db.settings.goalHours) state.db.settings.goalHours = loadGoalPref();
  state.goalHours = state.db.settings.goalHours;
}

async function reload() {
  // Con cambios sin guardar, primero se guardan: recargar los borraría.
  if (dirty) return void (await flush(true));

  const before = revision;
  const result = await Store.load(loaded ? etag : "");
  // Si se cambió algo mientras tanto, esta respuesta ya es vieja.
  if (before !== revision) return;

  if (result.unchanged) {
    if (state.storageAvailable) return; // nada que volver a pintar
    state.storageAvailable = true;
  } else if (result.ok) {
    loaded = true;
    adopt(result);
  } else {
    // Sin servidor, load() devuelve una base vacía: no debe reemplazar los datos.
    state.storageAvailable = false;
  }
  emit();
}

function subscribe(fn) {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

function emit() {
  for (const fn of subscribers) {
    fn(state);
  }
}

function commit() {
  state.db.updatedAt = new Date().toISOString();
  state.db.entries = C.rebuild(state.db.entries, state.db.blocks);
  Registry.sync(state.db);
  revision += 1;
  dirty = true;
  emit();
  return flush();
}

// Guarda lo pendiente. Va de a uno: si hay un guardado en curso, ese mismo
// se encarga también de los cambios nuevos. quiet: sin aviso si falla.
function flush(quiet = false) {
  if (!flushing) {
    clearTimeout(retryTimer);
    flushing = savePending().then((result) => {
      flushing = null;
      state.storageAvailable = Store.isAvailable();
      if (result.ok) {
        state.lastSavedAt = new Date();
      } else {
        retryTimer = setTimeout(() => flush(true), RETRY_MS);
        retryTimer.unref?.(); // en las pruebas (Node), no deja el proceso abierto
        if (!quiet) globalThis.dispatchEvent(new CustomEvent("tempo:storage-error", { detail: result }));
      }
      emit();
      return result;
    });
  }
  return flushing;
}

async function savePending() {
  let result = { ok: true };

  while (dirty) {
    // Si nunca se pudo leer el servidor, guardar borraría lo que hay en él.
    if (!loaded && !(await mergeRemote())) return { ok: false, reason: "not-loaded" };

    const saving = revision;
    const file = Store.toFile(state.db);
    attempts.set(file.updatedAt, file);
    result = await Store.save(file, etag);

    if (result.ok) {
      etag = result.etag;
      base = file;
      attempts.clear();
      if (saving === revision) dirty = false;
    } else if (result.reason !== "conflict" || !(await mergeRemote())) {
      return result;
    }
  }

  return result;
}

// Trae lo del servidor y le suma los cambios hechos aquí.
async function mergeRemote() {
  const result = await Store.load();
  if (!result.ok) return false;

  const remote = Store.toFile(result.db);
  // Si lo que hay allá es un guardado nuestro, se compara contra ese.
  const from = attempts.get(remote.updatedAt) || base;
  state.db = Store.normalizeDB(Merge.merge(from, Store.toFile(state.db), remote));
  readGoal();
  loaded = true;
  etag = result.etag;
  base = remote;
  attempts.clear();
  return true;
}

function hasUnsaved() {
  return dirty;
}

function getState() {
  return state;
}

/* ---------- Preferencias y filtros ---------- */

function setGroupSameDay(enabled) {
  state.groupSameDay = Boolean(enabled);

  try {
    localStorage.setItem(GROUP_PREF_KEY, state.groupSameDay ? "1" : "0");
  } catch {
    // La preferencia es solo visual; si no hay localStorage, sigue funcionando.
  }

  emit();
  return state.groupSameDay;
}

function toggleGroupExpansion(key) {
  if (!key) return false;

  if (state.expandedGroups.has(key)) {
    state.expandedGroups.delete(key);
  } else {
    state.expandedGroups.add(key);
  }

  emit();
  return state.expandedGroups.has(key);
}

function isGroupExpanded(key) {
  return state.expandedGroups.has(key);
}

/* ---------- Marcas de día ---------- */

// data: { kind, start, end, reason, overtime }. Sin nada que marcar, la quita.
function setDay(date, data) {
  if (!U.isValidISODate(date)) return false;
  const days = Days.set(state.db.days, date, data, new Date().toISOString());
  const strip = (day) => JSON.stringify(day ? { ...day, updatedAt: "" } : null);
  if (strip(days.find((day) => day.date === date)) === strip(Days.find(state.db, date))) return true;
  state.db.days = days;
  commit();
  return true;
}

// Varias marcas a la vez (texto pegado): se suman a lo que ya tenga cada día.
function saveDayMarks(marks) {
  if (!marks.length) return true;
  state.db.days = Days.applyMarks(state.db.days, marks, new Date().toISOString());
  commit();
  return true;
}

// Cómo quedarían los días con esas marcas, sin guardar: { days, problems }.
function previewDayMarks(marks) {
  const days = Days.applyMarks(state.db.days, marks, new Date().toISOString());
  const problems = [];
  for (const date of new Set(marks.map((mark) => mark.date))) {
    const day = days.find((item) => item.date === date);
    const problem = day && Days.validate(day);
    if (problem) {
      const line = marks.filter((mark) => mark.date === date).pop().line;
      problems.push({ line, message: problem.message });
    }
  }
  return { days, problems };
}

function setDailyGoal(hours) {
  const value = Number(hours);
  if (!Number.isFinite(value) || value <= 0 || value > 24) return false;
  if (value === state.goalHours) return true;
  state.goalHours = value;
  state.db.settings = { ...state.db.settings, goalHours: value };
  commit();
  return true;
}

// Un tema o etiqueta que ya no existe deja de filtrar.
function ensureFiltersValid() {
  const names = L.names(state.db);
  for (const [key, type] of [["general", "general"], ["tag", "tags"]]) {
    if (state.filters[key] === "all") continue;
    const target = U.textKey(state.filters[key]);
    state.filters[key] = names[type].find((name) => U.textKey(name) === target) || "all";
  }
}

function setFilter(patch) {
  let changed = false;

  for (const [key, value] of Object.entries(patch || {})) {
    if (state.filters[key] !== value) {
      state.filters[key] = value;
      changed = true;
    }
  }

  if (changed) emit();
}

function resetFilters() {
  Object.assign(state.filters, { query: "", general: "all", tag: "all", range: "all", from: "", to: "" });
  emit();
}

function filteredEntries() {
  return Q.filtered(state.db, state.filters);
}

/* ---------- Registros ---------- */

function getEntry(id) {
  return Rec.getEntry(state.db, id);
}

function getItem(id) {
  return Rec.getItem(state.db, id);
}

function simulate(items, replaceId) {
  return Rec.simulate(state.db, items, replaceId);
}

function replaceRecords(entries, blocks) {
  const before = { entries: state.db.entries, blocks: state.db.blocks };
  state.db.entries = entries;
  state.db.blocks = blocks;
  commit();
  undoPoint = { ...before, stamp: state.db.updatedAt };
}

// Guarda en una sola operación. Con replaceId, sustituye ese elemento.
function saveItems(items, replaceId) {
  const result = simulate(items, replaceId);
  if (!result) return null;
  L.keepTags(state.db, result.own);
  replaceRecords(result.entries, result.blocks);
  return result;
}

function deleteItem(id) {
  const item = getItem(id);
  if (!item) return false;
  const next = Rec.apply(state.db, [], id);
  replaceRecords(next.entries, next.blocks);
  return true;
}

// Solo deshace si nada cambió después (ni aquí ni en otra pestaña).
function undo() {
  if (!undoPoint || undoPoint.stamp !== state.db.updatedAt) return false;
  state.db.entries = undoPoint.entries;
  state.db.blocks = undoPoint.blocks;
  undoPoint = null;
  commit();
  return true;
}

function clearEntries() {
  // Las propuestas salen del registro: se guardan antes de borrarlo.
  const recurring = Rep.list(state.db);
  if (recurring.length) state.db.recurring = recurring;
  state.db.entries = [];
  state.db.blocks = [];
  state.db.days = [];
  state.db.activeTimer = null;
  commit();
}

/* ---------- Temporizador ---------- */

function getActiveTimer() {
  return state.db.activeTimer;
}

function startTimer(payload) {
  if (state.db.activeTimer) return false;

  state.db.activeTimer = {
    id: U.uid(),
    startedAt: new Date().toISOString(),
    generalTheme: String(payload.generalTheme || "").trim().slice(0, 80),
    specificTheme: String(payload.specificTheme || "").trim().slice(0, 80),
    description: String(payload.description || "").trim().slice(0, 500),
    tags: Store.normalizeTags(payload.tags),
  };

  L.keepTags(state.db, [state.db.activeTimer]);
  commit();
  return true;
}

function stopTimer() {
  const timer = state.db.activeTimer;
  if (!timer) return null;

  const started = new Date(timer.startedAt);
  const now = new Date();
  const durationSec = U.clamp(Math.round((now.getTime() - started.getTime()) / 1000), 1, 86400);
  const entry = Store.normalizeEntry({
    id: U.uid(),
    date: U.isoDate(started),
    start: `${U.pad2(started.getHours())}:${U.pad2(started.getMinutes())}`,
    durationSec,
    generalTheme: timer.generalTheme,
    specificTheme: timer.specificTheme,
    description: timer.description,
    tags: timer.tags,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });

  if (!entry) return null;

  state.db.entries.push(entry);
  state.db.activeTimer = null;
  commit();
  return entry;
}

function cancelTimer() {
  if (!state.db.activeTimer) return false;
  state.db.activeTimer = null;
  commit();
  return true;
}

function elapsedSeconds(timer) {
  if (!timer) return 0;
  const started = Date.parse(timer.startedAt);
  if (!Number.isFinite(started)) return 0;
  return Math.max(0, Math.floor((Date.now() - started) / 1000));
}

/* ---------- Biblioteca ---------- */

// Ejecuta un cambio y guarda solo si hubo algo que guardar.
function change(result, changed) {
  if (changed) commit();
  return result;
}

function getLibrary() {
  return L.library(state.db);
}

function addTheme(type, name) {
  const result = L.add(state.db, type, name);
  return change(result, result.added);
}

function addThemes(type, names) {
  const result = L.addMany(state.db, type, names);
  return change(result, result.added);
}

function renameTheme(type, oldName, newName) {
  const result = L.rename(state.db, type, oldName, newName);
  if (result.renamed && type === "general" && U.textKey(state.filters.general) === U.textKey(oldName)) {
    state.filters.general = result.name;
  }
  return change(result, result.renamed);
}

function removeTheme(type, name) {
  const removed = L.remove(state.db, type, name);
  return change(removed, removed);
}

function clearLibrary() {
  const cleared = L.clear(state.db);
  return change(cleared, cleared);
}

/* ---------- Tareas repetidas ---------- */

function saveRecurring(data, id) {
  const item = Rep.save(state.db, data, id);
  if (item) L.keepTags(state.db, [item]);
  return change(item, Boolean(item));
}

function removeRecurring(id) {
  const removed = Rep.remove(state.db, id);
  return change(removed, removed);
}

/* ---------- Importar ---------- */

function importDB(incoming, choices) {
  const result = Imp.apply(state.db, incoming, choices);
  commit();
  return result;
}

export const State = {
  init,
  reload,
  hasUnsaved,
  subscribe,
  getState,
  setGroupSameDay,
  toggleGroupExpansion,
  isGroupExpanded,
  setDailyGoal,
  ensureFiltersValid,
  setFilter,
  resetFilters,
  filteredEntries,
  getEntry,
  getItem,
  simulate,
  saveItems,
  deleteItem,
  undo,
  clearEntries,
  getActiveTimer,
  startTimer,
  stopTimer,
  cancelTimer,
  elapsedSeconds,
  getLibrary,
  addTheme,
  addThemes,
  renameTheme,
  removeTheme,
  clearLibrary,
  saveRecurring,
  removeRecurring,
  importDB,
  setDay,
  saveDayMarks,
  previewDayMarks,
  // Lecturas sobre la base actual.
  rangeStart: Q.rangeStart,
  rangeLabel: Q.rangeLabel,
  rangeBounds: () => Q.rangeBounds(state.filters),
  groupEntries: Q.group,
  themeBreakdown: Q.themeBreakdown,
  todayEntries: () => Q.today(state.db),
  weekTotal: () => Q.weekTotal(state.db),
  averagePerDay: () => Q.averagePerDay(state.db),
  getDay: (date) => Days.find(state.db, date),
  getDays: () => state.db.days || [],
  validateDay: Days.validate,
  expectedSeconds: (date) => Days.expectedSeconds(state.db, date, state.goalHours),
  overtimeBetween: (from, to) => Days.overtimeBetween(state.db, from, to),
  getThemeNames: () => L.names(state.db),
  getThemeUsage: () => L.usageAll(state.db),
  sortedLibrary: (type, usage) => L.sorted(state.db, type, usage),
  tagOptions: (all) => L.tagOptions(state.db, all),
  libraryHas: (type, name) => L.has(state.db, type, name),
  usedThemesNotSaved: (type) => L.unsaved(state.db, type),
  quickMeetings: () => Rep.suggestions(state.db),
  getRecurring: () => Rep.list(state.db),
  compareImport: (incoming) => Imp.compare(state.db, incoming),
  resolveConflict: Imp.resolve,
};
