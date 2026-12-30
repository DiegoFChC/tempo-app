/* ==========================================================================
   Tempo — pantalla principal: resumen, filtros, temas y registro por día
   ========================================================================== */

import { Schedule as C } from "../core/schedule.js";
import { Utils as U } from "../core/utils.js";
import { State as S } from "../data/state.js";

const $ = (id) => document.getElementById(id);

const ICONS = {
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>',
  flag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4"/><path d="M5 4h11l-2 4 2 4H5"/></svg>',
  chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
};

function all() {
  S.ensureFiltersValid();

  renderHeader();
  renderStats();
  renderFilterState();
  renderThemeFilter();
  renderDataLists();
  renderThemes();
  renderLog();
  renderTimerState();
  renderSaveNote();
}

function renderHeader() {
  const today = U.todayISO();
  $("headerDate").textContent = U.formatLongDate(today);
  $("sideDate").textContent = U.formatShortDate(today);
}

function renderStats() {
  const today = S.todayEntries();
  const todayTotal = U.sumDurations(today);
  const week = S.weekTotal();
  const average = S.averagePerDay();

  $("statToday").textContent = U.formatDuration(todayTotal);
  $("statTodayMeta").textContent = today.length
    ? `${U.pluralize(today.length, "entrada", "entradas")} · ${goalNote(todayTotal)}`
    : "Sin registros todavía";

  const goal = $("goalInput");
  if (document.activeElement !== goal) goal.value = S.getState().goalHours;
  $("statWeek").textContent = U.formatDuration(week);
  $("statAvg").textContent = average ? U.formatDuration(average) : "—";
  const month = U.todayISO().slice(0, 8);
  const overtime = S.overtimeBetween(`${month}01`, `${month}31`);
  $("statOvertime").textContent = overtime ? U.formatDuration(overtime) : "—";
}

// Lo que falta o sobra contra lo esperado ese día (la meta, la jornada
// parcial, o nada si es fin de semana o no laborable).
function goalText(total, expected, day) {
  if (!expected) return day && day.kind === "off" ? "no laborable" : "fin de semana";
  const diff = Math.round(expected / 60 - total / 60);
  const goal = day && day.kind === "partial" ? "jornada" : "meta";
  if (!diff) return `${goal} de ${U.formatDuration(expected)} completa`;
  return diff > 0
    ? `faltan ${U.formatDuration(diff * 60)}`
    : `${U.formatDuration(-diff * 60)} sobre la ${goal}`;
}

function goalNote(total, date = U.todayISO()) {
  return goalText(total, S.expectedSeconds(date), S.getDay(date));
}

// Etiquetas de la marca del día: jornada parcial, no laborable y horas extra.
function dayMarks(day) {
  if (!day) return "";
  const marks = [];
  if (day.kind === "off") {
    marks.push(`<span class="day-mark day-mark--off">No laborable${day.reason ? ` · ${U.escapeHTML(day.reason)}` : ""}</span>`);
  }
  if (day.kind === "partial") {
    marks.push(`<span class="day-mark">Jornada ${C.formatRange(day.start, day.end)} · ${U.escapeHTML(day.reason)}</span>`);
  }
  for (const item of day.overtime) {
    const length = U.formatDuration((U.timeToMinutes(item.end) - U.timeToMinutes(item.start)) * 60);
    marks.push(`<span class="day-mark day-mark--extra">+${length} extra · ${C.formatRange(item.start, item.end)} · ${U.escapeHTML(item.reason)}</span>`);
  }
  return `<div class="day-marks">${marks.join("")}</div>`;
}

function entryLabel(entry) {
  const name = entry.description || entry.specificTheme || entry.generalTheme || "Sin tema";
  return name.length > 48 ? `${name.slice(0, 47)}…` : name;
}

function entryRange(entry) {
  return C.formatRange(entry.start, U.endTime(entry.start, entry.durationSec));
}

function conflictText([a, b]) {
  return `${entryRange(a)} (${entryLabel(a)}) se cruza con ${entryRange(b)} (${entryLabel(b)})`;
}

// Lo escrito en el buscador sin Enter no se pisa al repintar: solo cambia
// cuando cambia la búsqueda aplicada (por ejemplo, al quitar filtros).
let shownQuery = "";

function renderFilterState() {
  const { filters } = S.getState();
  const search = $("searchInput");

  if (filters.query !== shownQuery) {
    shownQuery = filters.query;
    search.value = filters.query;
  }

  document.querySelectorAll("#rangeChips .chip").forEach((button) => {
    const active = button.dataset.range === filters.range;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", active ? "true" : "false");
  });

  const custom = filters.range === "custom";
  for (const [id, value] of [["fromDate", filters.from], ["toDate", filters.to]]) {
    const input = $(id);
    if (document.activeElement !== input) input.value = custom ? value : "";
  }
  $("dateFilter").classList.toggle("is-active", custom);

  $("clearFilters").hidden = !(filters.query || filters.general !== "all" || filters.tag !== "all" || custom);
}

function renderThemeFilter() {
  const select = $("themeFilter");
  const { filters } = S.getState();
  const themes = S.getThemeNames().general;

  select.innerHTML =
    '<option value="all">Todos los temas</option>' +
    themes
      .map((theme) => `<option value="${U.escapeHTML(theme)}">${U.escapeHTML(theme)}</option>`)
      .join("");

  select.value = filters.general;

  // Etiquetas generales primero y luego los tickets (ABC-123), como en el selector.
  const tags = S.getThemeNames().tags;
  const group = (label, list) =>
    list.length
      ? `<optgroup label="${label}">${list
          .map((tag) => `<option value="${U.escapeHTML(tag)}">${U.escapeHTML(tag)}</option>`)
          .join("")}</optgroup>`
      : "";
  const tagSelect = $("tagFilter");
  tagSelect.innerHTML =
    '<option value="all">Todas las etiquetas</option>' +
    group("Etiquetas", tags.filter((tag) => !U.isTicket(tag))) +
    group("Tickets", tags.filter((tag) => U.isTicket(tag)));
  tagSelect.value = filters.tag;
}

function renderDataLists() {
  const themes = S.getThemeNames();

  $("generalThemes").innerHTML = themes.general
    .map((theme) => `<option value="${U.escapeHTML(theme)}"></option>`)
    .join("");

  $("specificThemes").innerHTML = themes.specific
    .map((theme) => `<option value="${U.escapeHTML(theme)}"></option>`)
    .join("");
}

function renderThemes() {
  const { filters } = S.getState();
  const items = S.themeBreakdown(S.filteredEntries());

  $("themeRange").textContent = S.rangeLabel(filters.range, filters);

  if (!items.length) {
    $("themeBreakdown").innerHTML =
      '<p class="theme-empty">Registra tiempo para ver cómo se reparte entre tus temas.</p>';
    return;
  }

  $("themeBreakdown").innerHTML = items
    .slice(0, 7)
    .map(
      (item) => `
          <div class="theme-row">
            <div class="theme-row__top">
              <span class="theme-row__name">
                <i class="dot" style="--hue:${item.hue}"></i>${U.escapeHTML(item.name)}
              </span>
              <span class="theme-row__value">${U.formatDuration(item.total)}</span>
            </div>
            <div class="theme-row__track">
              <span style="width:${Math.max(3, item.pct).toFixed(1)}%;--hue:${item.hue}"></span>
            </div>
          </div>`
    )
    .join("");
}

// El registro se pinta por partes: días completos hasta juntar PAGE entradas.
const PAGE = 100;
let pageLimit = PAGE;
let pageFor = "";

function firstDays(groups) {
  let count = 0;
  const end = groups.findIndex((group) => (count += group.entries.length) >= pageLimit);
  return end < 0 ? groups : groups.slice(0, end + 1);
}

function showMore() {
  const before = $("dayList").querySelectorAll(".day").length;
  pageLimit += PAGE;
  renderLog();
  // El botón cambió de lugar: el foco sigue en el primer día nuevo.
  const next = $("dayList").querySelectorAll(".day")[before];
  if (next) {
    next.tabIndex = -1;
    next.focus({ preventScroll: true });
  }
}

function renderLog() {
  const { groupSameDay, filters } = S.getState();
  const view = JSON.stringify([filters, groupSameDay]);
  if (view !== pageFor) {
    pageFor = view;
    pageLimit = PAGE;
  }
  const entries = S.filteredEntries();
  const total = U.sumDurations(entries);
  const groups = S.groupEntries(entries, { groupSameDay });
  addCoveredBlocks(groups);
  addMarkedDays(groups);
  const visibleCount = groups.reduce((sum, group) => sum + group.entries.length, 0);

  const toggle = $("groupSameToggle");
  if (toggle) toggle.checked = groupSameDay;

  $("logMeta").textContent = groupSameDay && visibleCount !== entries.length
    ? `${U.pluralize(entries.length, "entrada", "entradas")} · ${U.formatDuration(total)} · ${visibleCount} visibles`
    : `${U.pluralize(entries.length, "entrada", "entradas")} · ${U.formatDuration(total)}`;

  if (!groups.length) {
    $("dayList").innerHTML = emptyState();
    return;
  }

  const visible = firstDays(groups);
  const rest = groups.length - visible.length;
  $("dayList").innerHTML =
    visible.map((group) => daySection(group, groupSameDay)).join("") +
    (rest
      ? `<button type="button" class="btn btn--ghost day-list__more" data-action="show-more">Ver más · ${U.pluralize(rest, "día anterior", "días anteriores")}</button>`
      : "");
  markClamped();
}

/* ---------- Descripciones largas: se cortan y se abren con un clic ---------- */

// Las que están abiertas (por id de la entrada). Duran lo que la sesión.
const openDescriptions = new Set();

function descriptionHTML(text, key) {
  if (!text) return "";
  const open = openDescriptions.has(key);
  return `<p class="entry__desc${open ? " is-open" : ""}" data-desc-key="${U.escapeHTML(key)}">${U.escapeHTML(text)}</p>`;
}

// Solo se pueden abrir las que no caben (o las que ya están abiertas).
function markClamped(root = $("dayList")) {
  for (const p of root.querySelectorAll(".entry__desc")) {
    const open = p.classList.contains("is-open");
    const can = open || p.scrollHeight > p.clientHeight + 1;
    p.classList.toggle("can-toggle", can);
    if (can) {
      p.tabIndex = 0;
      p.setAttribute("role", "button");
      p.setAttribute("aria-expanded", open ? "true" : "false");
      p.title = open ? "Ver menos" : "Ver todo";
    } else {
      p.removeAttribute("tabindex");
      p.removeAttribute("role");
      p.removeAttribute("aria-expanded");
      p.removeAttribute("title");
    }
  }
}

function toggleDescription(p) {
  const key = p.dataset.descKey;
  const open = !openDescriptions.has(key);
  if (open) openDescriptions.add(key);
  else openDescriptions.delete(key);
  p.classList.toggle("is-open", open);
  markClamped(p.parentElement);
}

// Días marcados sin registros (un festivo, por ejemplo) también se ven.
function addMarkedDays(groups) {
  if (!isWholeDay()) return;

  const { from, to } = S.rangeBounds();
  const dates = new Set(groups.map((group) => group.date));
  const missing = S.getDays().filter(
    (day) => !dates.has(day.date) && (!from || day.date >= from) && (!to || day.date <= to)
  );
  if (!missing.length) return;

  for (const day of missing) {
    groups.push({ date: day.date, entries: [], rawCount: 0, total: 0, groupedCount: 0 });
  }
  groups.sort((a, b) => b.date.localeCompare(a.date));
}

// Un bloque sin ningún hueco no tiene entradas: hay que mostrarlo para poder editarlo.
function addCoveredBlocks(groups) {
  const { db } = S.getState();
  if (!isWholeDay()) return;

  const { from } = S.rangeBounds();
  const used = new Set(db.entries.map((entry) => entry.blockId));

  for (const block of db.blocks) {
    if (used.has(block.id) || (from && block.date < from)) continue;
    const group = groups.find((item) => item.date === block.date);
    if (group) (group.covered = group.covered || []).push(block);
  }
}

function dayNotices(group) {
  const covered = (group.covered || []).map(
    (block) => `
        <div class="day-notice">
          <span>El bloque de ${C.formatRange(block.start, block.end)} (${U.escapeHTML(entryLabel(block))}) no tiene huecos libres.</span>
          <button type="button" class="link" data-action="edit" data-id="${U.escapeHTML(block.id)}">Editar</button>
          <button type="button" class="link" data-action="delete" data-id="${U.escapeHTML(block.id)}">Eliminar</button>
        </div>`
  );

  const pairs = C.conflicts(S.getState().db.entries.filter((entry) => entry.date === group.date));
  if (!pairs.length) return covered.join("");

  // Lo normal es que el bloque largo sea el que debe ceder.
  const longest = pairs.flat().reduce((a, b) => (b.durationSec > a.durationSec ? b : a));
  const action = longest.blockId
    ? `<button type="button" class="link" data-action="edit" data-id="${U.escapeHTML(longest.id)}">Editar el bloque</button>`
    : `<button type="button" class="link" data-action="make-flex" data-id="${U.escapeHTML(longest.id)}">Ajustar ${entryRange(longest)} a los huecos</button>`;

  return (
    covered.join("") +
    `<div class="day-notice day-notice--warn" title="${U.escapeHTML(pairs.map(conflictText).join("\n"))}">
        <span>${U.pluralize(pairs.length, "cruce", "cruces")} de horario: ese tiempo se está contando doble.</span>
        ${action}
      </div>`
  );
}

function flexPill(entry) {
  const block = entry.blockId ? S.getItem(entry.blockId) : null;
  return block
    ? `<span class="entry-group-pill" title="Parte del bloque de ${C.formatRange(block.start, block.end)}. Se acomoda sola.">Ajustable</span>`
    : "";
}

function emptyState() {
  const hasData = S.getState().db.entries.length > 0;

  if (!hasData) {
    return `
        <div class="empty">
          <span class="empty__icon">${ICONS.clock}</span>
          <h3>Aún no hay registros</h3>
          <p>Añade tu primera entrada con el formulario de arriba. Cada día suma su propio total automáticamente.</p>
        </div>`;
  }

  return `
      <div class="empty">
        <span class="empty__icon">${ICONS.clock}</span>
        <h3>Nada por aquí</h3>
        <p>No hay entradas que coincidan con los filtros actuales.</p>
        <button type="button" class="btn btn--ghost btn--sm" data-action="reset-filters">Ver todo el registro</button>
      </div>`;
}

// Con filtros activos el total del día es parcial y no se compara con la meta.
function isWholeDay() {
  const { filters } = S.getState();
  return !filters.query.trim() && filters.general === "all" && filters.tag === "all";
}

function daySection(group, grouped) {
  const info = U.dayInfo(group.date);
  const count = group.rawCount;
  const groupedNote = grouped && group.groupedCount
    ? ` · ${U.pluralize(group.entries.length, "línea visible", "líneas visibles")}`
    : "";

  return `
      <section class="day">
        <header class="day__head">
          <div class="day__title">
            <h3>${U.escapeHTML(info.title)}</h3>
            <span>${U.escapeHTML(info.subtitle)}</span>
          </div>
          <div class="day__total">
            <strong>${U.formatDuration(group.total)}</strong>
            <span>${U.pluralize(count, "entrada", "entradas")}${groupedNote}${isWholeDay() ? ` · ${goalNote(group.total, group.date)}` : ""}</span>
            <button type="button" class="icon-btn icon-btn--sm" data-action="mark-day" data-date="${group.date}" title="Horas extra, jornada parcial o festivo" aria-label="Marcar el ${U.escapeHTML(info.title)}: horas extra, jornada parcial o festivo">${ICONS.flag}</button>
          </div>
        </header>
        ${dayMarks(S.getDay(group.date))}
        ${dayNotices(group)}
        <div class="day__entries">
          ${group.entries.map((entry) => entryRow(entry, grouped)).join("")}
        </div>
      </section>`;
}

function entryRow(entry, grouped) {
  const hasGeneral = Boolean(entry.generalTheme);
  const hue = hasGeneral ? U.hueFromString(entry.generalTheme) : 225;
  const end = U.endTime(entry.start, entry.durationSec);
  const isGroup = grouped && entry._grouped && entry._count > 1;

  const tags = [];
  if (hasGeneral) {
    tags.push(
      `<span class="tag" style="--hue:${hue}"><i class="tag__dot"></i>${U.escapeHTML(entry.generalTheme)}</span>`
    );
  }
  if (entry.specificTheme) {
    tags.push(`<span class="tag tag--muted">${U.escapeHTML(entry.specificTheme)}</span>`);
  }
  if (!tags.length) {
    tags.push('<span class="tag tag--muted">Sin tema</span>');
  }

  const description = descriptionHTML(entry.description, isGroup ? `g:${entry._groupKey}` : entry.id);

  const keywords = Array.isArray(entry.tags) && entry.tags.length
    ? `<div class="entry__keywords" aria-label="Etiquetas opcionales">${entry.tags
          .map((tag) => `<span class="entry-keyword">${U.escapeHTML(tag)}</span>`)
          .join("")}</div>`
    : "";

  if (isGroup) {
    const expanded = S.isGroupExpanded(entry._groupKey);
    const children = expanded
      ? `<div class="entry-group__children" id="group-${U.escapeHTML(entry._groupKey)}">
            ${entry._items
              .map((child) => childEntryRow(child, hue))
              .join("")}
          </div>`
      : "";

    return `
        <div class="entry-group${expanded ? " is-expanded" : ""}">
          <article class="entry is-grouped" style="--hue:${hue}">
            <div class="entry__time entry__time--grouped">
              <span class="entry__group-badge">×${entry._count}</span>
              <span class="entry__end">agrupadas</span>
            </div>
            <div class="entry__main">
              <div class="entry__tags">${tags.join("")}<span class="entry-group-pill" title="Entradas iguales agrupadas visualmente">${U.pluralize(entry._count, "entrada", "entradas")}</span></div>
              ${description}
              ${keywords}
            </div>
            <div class="entry__aside">
              <span class="entry__duration">${U.formatDuration(entry.durationSec)}</span>
              <div class="entry__actions">
                <button type="button" class="icon-btn entry-expand" data-action="toggle-group" data-group-key="${U.escapeHTML(entry._groupKey)}" aria-expanded="${expanded ? "true" : "false"}" aria-label="${expanded ? "Ocultar detalle" : "Ver detalle"}" title="${expanded ? "Ocultar detalle" : "Ver detalle"}">
                  ${ICONS.chevron}
                </button>
                <button type="button" class="icon-btn" data-action="reuse" data-id="${U.escapeHTML(entry.id)}" title="Reutilizar esta tarea" aria-label="Reutilizar esta tarea">${ICONS.copy}</button>
              </div>
            </div>
          </article>
          ${children}
        </div>`;
  }

  return `
      <article class="entry" style="--hue:${hue}">
        <div class="entry__time">
          <span class="entry__start">${C.formatTime(entry.start)}</span>
          <span class="entry__end">${C.formatTime(end)}</span>
        </div>
        <div class="entry__main">
          <div class="entry__tags">${tags.join("")}${flexPill(entry)}</div>
          ${description}
          ${keywords}
        </div>
        <div class="entry__aside">
          <span class="entry__duration">${U.formatDuration(entry.durationSec)}</span>
          <div class="entry__actions">
            <button type="button" class="icon-btn" data-action="reuse" data-id="${U.escapeHTML(entry.id)}" title="Reutilizar entrada" aria-label="Reutilizar entrada">${ICONS.copy}</button>
            <button type="button" class="icon-btn" data-action="edit" data-id="${U.escapeHTML(entry.id)}" title="Editar entrada" aria-label="Editar entrada">${ICONS.edit}</button>
            <button type="button" class="icon-btn icon-btn--danger" data-action="delete" data-id="${U.escapeHTML(entry.id)}" title="Eliminar entrada" aria-label="Eliminar entrada">${ICONS.trash}</button>
          </div>
        </div>
      </article>`;
}

function childEntryRow(entry, hue) {
  const end = U.endTime(entry.start, entry.durationSec);
  const tags = Array.isArray(entry.tags) && entry.tags.length
    ? `<div class="entry__keywords" aria-label="Etiquetas opcionales">${entry.tags
          .map((tag) => `<span class="entry-keyword">${U.escapeHTML(tag)}</span>`)
          .join("")}</div>`
    : "";
  const description = descriptionHTML(entry.description, entry.id);

  return `
      <article class="entry entry--child" style="--hue:${hue}">
        <div class="entry__time">
          <span class="entry__start">${C.formatTime(entry.start)}</span>
          <span class="entry__end">${C.formatTime(end)}</span>
        </div>
        <div class="entry__main">
          <div class="entry__child-label">${entry.blockId ? "Parte de un bloque ajustable" : "Entrada individual"}</div>
          ${description}
          ${tags}
        </div>
        <div class="entry__aside">
          <span class="entry__duration">${U.formatDuration(entry.durationSec)}</span>
          <div class="entry__actions">
            <button type="button" class="icon-btn" data-action="reuse" data-id="${U.escapeHTML(entry.id)}" title="Reutilizar entrada" aria-label="Reutilizar entrada">${ICONS.copy}</button>
            <button type="button" class="icon-btn" data-action="edit" data-id="${U.escapeHTML(entry.id)}" title="Editar entrada" aria-label="Editar entrada">${ICONS.edit}</button>
            <button type="button" class="icon-btn icon-btn--danger" data-action="delete" data-id="${U.escapeHTML(entry.id)}" title="Eliminar entrada" aria-label="Eliminar entrada">${ICONS.trash}</button>
          </div>
        </div>
      </article>`;
}

function renderTimerState() {
  const timer = S.getActiveTimer();
  const bar = $("runningBar");
  const startButton = $("startTimerBtn");

  startButton.disabled = Boolean(timer);
  startButton.title = timer ? "Detén el temporizador actual para iniciar otro" : "";

  if (!timer) {
    bar.hidden = true;
    return;
  }

  const started = new Date(timer.startedAt);
  const theme = [timer.generalTheme, timer.specificTheme].filter(Boolean).join(" · ");

  bar.hidden = false;
  $("runningTitle").textContent = theme || "Sin tema";
  $("runningSince").textContent = `En curso desde las ${C.formatTime(`${started.getHours()}:${U.pad2(started.getMinutes())}`)}`;
  $("runningElapsed").textContent = U.formatTimer(S.elapsedSeconds(timer));
}

function renderSaveNote() {
  const note = $("saveNote");
  const wrapper = note.parentElement;
  const { storageAvailable } = S.getState();

  wrapper.classList.toggle("is-error", !storageAvailable);
  note.textContent = storageAvailable
    ? "Guardado automático en servidor"
    : "Sin conexión con el servidor · revisa el contenedor";
}

export const Render = { all, ICONS, goalNote, goalText, dayMarks, entryLabel, entryRange, conflictText, markClamped, toggleDescription, showMore };
