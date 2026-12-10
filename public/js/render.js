/* ==========================================================================
   Tempo — render del DOM
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const S = App.State;

  const $ = (id) => document.getElementById(id);

  const ICONS = {
    copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>',
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  };

  const THEME_TYPES = ["general", "specific", "tags"];
  const QUICK_LIMIT = 8;

  function all() {
    S.ensureFiltersValid();

    renderHeader();
    renderStats();
    renderFilterState();
    renderThemeFilter();
    renderDataLists();
    renderThemeTools();
    renderLibrary();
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
      ? `${U.pluralize(today.length, "entrada", "entradas")}`
      : "Sin registros todavía";
    $("statWeek").textContent = U.formatDuration(week);
    $("statAvg").textContent = average ? U.formatDuration(average) : "—";
  }

  function renderFilterState() {
    const { filters } = S.getState();
    const search = $("searchInput");

    if (search.value !== filters.query) search.value = filters.query;

    document.querySelectorAll("#rangeChips .chip").forEach((button) => {
      const active = button.dataset.range === filters.range;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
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

  function usageCount(usage, name) {
    const key = name.toLocaleLowerCase("es");
    const item = usage.find((entry) => entry.name.toLocaleLowerCase("es") === key);
    return item ? item.count : 0;
  }

  function sortedLibrary(type, usage) {
    const collator = new Intl.Collator("es");

    return (S.getLibrary()[type] || [])
      .map((name) => ({ name, count: usageCount(usage[type], name) }))
      .sort((a, b) => b.count - a.count || collator.compare(a.name, b.name));
  }

  function parseTagList(value) {
    const seen = new Set();
    const list = [];

    for (const raw of String(value || "").split(",")) {
      const name = raw.trim().slice(0, 40);
      const key = name.toLocaleLowerCase("es");
      if (!key || seen.has(key)) continue;
      seen.add(key);
      list.push(name);
    }

    return list;
  }

  function themeFieldConfig(type) {
    if (type === "general") {
      return { inputId: "fGeneral", hostId: "generalQuick", label: "tema general" };
    }
    if (type === "specific") {
      return { inputId: "fSpecific", hostId: "specificQuick", label: "tema específico" };
    }
    return { inputId: "fTags", hostId: "tagsQuick", label: "etiqueta" };
  }

  function renderThemeTools() {
    const usage = S.getThemeUsage();

    for (const type of THEME_TYPES) {
      const config = themeFieldConfig(type);
      const input = $(config.inputId);
      const host = $(config.hostId);
      const items = sortedLibrary(type, usage);
      const currentTags = type === "tags" ? parseTagList(input.value) : [];

      if (!items.length) {
        host.hidden = true;
        host.innerHTML = "";
      } else {
        const visible = items.slice(0, QUICK_LIMIT);
        const rest = items.length - visible.length;

        host.hidden = false;
        host.innerHTML =
          visible
            .map((item) => {
              const active =
                type === "tags" &&
                currentTags.some(
                  (tag) => tag.toLocaleLowerCase("es") === item.name.toLocaleLowerCase("es")
                );

              return `
                <button type="button" class="quick-chip${active ? " is-active" : ""}" data-pick-theme="${type}" data-input="${config.inputId}" data-name="${U.escapeHTML(item.name)}" aria-pressed="${active ? "true" : "false"}" title="Usar “${U.escapeHTML(item.name)}”">
                  <i class="quick-chip__dot" style="--hue:${U.hueFromString(item.name)}"></i>
                  <span class="quick-chip__name">${U.escapeHTML(item.name)}</span>
                  ${item.count ? `<span class="quick-chip__count">${item.count}</span>` : ""}
                </button>`;
            })
            .join("") +
          (rest
            ? `<button type="button" class="quick-chip quick-chip--more" data-open-library title="Ver toda la biblioteca">+${rest}</button>`
            : "");
      }

      const save = document.querySelector(`[data-save-theme="${type}"]`);
      if (!save) continue;

      const values =
        type === "tags" ? parseTagList(input.value) : [input.value.trim()].filter(Boolean);
      const pending = values.filter((value) => !S.libraryHas(type, value));
      const saved = values.length > 0 && pending.length === 0;
      const label = save.querySelector("span");

      save.disabled = !values.length || saved;
      save.classList.toggle("is-saved", saved);
      save.title = !values.length
        ? `Escribe una ${config.label} para guardarla en la biblioteca`
        : saved
          ? "Todo está guardado en la biblioteca"
          : "Guardar en la biblioteca";
      if (label) label.textContent = saved ? "Guardado" : "Guardar";
    }
  }

  function renderLibrary() {
    const usage = S.getThemeUsage();
    const library = S.getLibrary();

    for (const type of THEME_TYPES) {
      const list = $(`${type}LibraryList`);
      const counter = $(`${type}LibraryCount`);
      const usedButton = document.querySelector(`[data-add-used="${type}"]`);
      const items = sortedLibrary(type, usage);
      const isTags = type === "tags";

      counter.textContent = `${items.length} ${
        items.length === 1 ? (isTags ? "guardada" : "guardado") : isTags ? "guardadas" : "guardados"
      }`;

      if (!items.length) {
        list.innerHTML = isTags
          ? '<p class="library-empty">Todavía no hay etiquetas guardadas. Añade varias arriba separadas por comas o guarda las que escribas en el formulario.</p>'
          : '<p class="library-empty">Todavía no hay temas guardados. Añade uno arriba o guarda el que escribas en el formulario.</p>';
      } else {
        list.innerHTML = items
          .map(
            (item) => `
              <span class="library-chip">
                <i class="library-chip__dot" style="--hue:${U.hueFromString(item.name)}"></i>
                <span class="library-chip__name" title="${U.escapeHTML(item.name)}">${U.escapeHTML(item.name)}</span>
                ${item.count ? `<span class="library-chip__count" title="Usado en ${U.pluralize(item.count, "entrada", "entradas")}">${item.count}</span>` : ""}
                <button type="button" class="library-chip__edit" data-edit-theme="${type}" data-name="${U.escapeHTML(item.name)}" aria-label="Editar ${U.escapeHTML(item.name)}" title="Editar etiqueta">${ICONS.edit}</button>
                <button type="button" class="library-chip__remove" data-remove-theme="${type}" data-name="${U.escapeHTML(item.name)}" aria-label="Quitar ${U.escapeHTML(item.name)} de la biblioteca" title="Quitar de la biblioteca">${ICONS.close}</button>
              </span>`
          )
          .join("");
      }

      if (usedButton) {
        const pending = S.usedThemesNotSaved(type).length;
        usedButton.disabled = pending === 0;
        usedButton.textContent = pending
          ? isTags
            ? `Añadir las usadas en el registro (${pending})`
            : `Añadir los usados en el registro (${pending})`
          : isTags
            ? "No hay etiquetas usadas pendientes"
            : "No hay temas usados pendientes";
      }
    }

    const total =
      library.general.length + library.specific.length + (library.tags || []).length;
    $("clearLibraryBtn").disabled = total === 0;
  }

  function renderThemes() {
    const { filters } = S.getState();
    const items = S.themeBreakdown(S.filteredEntries());

    $("themeRange").textContent = S.rangeLabel(filters.range);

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

  function renderLog() {
    const { groupSameDay } = S.getState();
    const entries = S.filteredEntries();
    const total = U.sumDurations(entries);
    const groups = S.groupEntries(entries, { groupSameDay });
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

    $("dayList").innerHTML = groups.map((group) => daySection(group, groupSameDay)).join("");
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
            <span>${U.pluralize(count, "entrada", "entradas")}${groupedNote}</span>
          </div>
        </header>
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

    const description = entry.description
      ? `<p class="entry__desc">${U.escapeHTML(entry.description)}</p>`
      : "";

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
          <span class="entry__start">${U.escapeHTML(entry.start)}</span>
          <span class="entry__end">${U.escapeHTML(end)}</span>
        </div>
        <div class="entry__main">
          <div class="entry__tags">${tags.join("")}</div>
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
    const description = entry.description
      ? `<p class="entry__desc">${U.escapeHTML(entry.description)}</p>`
      : "";

    return `
      <article class="entry entry--child" style="--hue:${hue}">
        <div class="entry__time">
          <span class="entry__start">${U.escapeHTML(entry.start)}</span>
          <span class="entry__end">${U.escapeHTML(end)}</span>
        </div>
        <div class="entry__main">
          <div class="entry__child-label">Entrada individual</div>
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
    $("runningSince").textContent = `En curso desde las ${U.pad2(started.getHours())}:${U.pad2(started.getMinutes())}`;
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

  App.Render = { all, themeTools: renderThemeTools, library: renderLibrary };
})(window);
