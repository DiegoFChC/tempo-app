/* ==========================================================================
   Tempo — render del DOM
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const S = App.State;
  const C = App.Schedule;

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
    renderDailyQuick();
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
      ? `${U.pluralize(today.length, "entrada", "entradas")} · ${goalNote(todayTotal)}`
      : "Sin registros todavía";

    const goal = $("goalInput");
    if (document.activeElement !== goal) goal.value = S.getState().goalHours;
    $("statWeek").textContent = U.formatDuration(week);
    $("statAvg").textContent = average ? U.formatDuration(average) : "—";
  }

  function goalNote(total) {
    const { goalHours } = S.getState();
    const diff = Math.round(goalHours * 60 - total / 60);
    if (!diff) return `meta de ${U.formatDuration(goalHours * 3600)} completa`;
    return diff > 0
      ? `faltan ${U.formatDuration(diff * 60)}`
      : `${U.formatDuration(-diff * 60)} sobre la meta`;
  }

  function renderDailyQuick() {
    const host = $("dailyQuick");
    const templates = S.getRecurring();

    renderRecurringList(templates);
    host.innerHTML = templates
      .map(
        (item) => `
          <button type="button" class="quick-chip" data-daily="${U.escapeHTML(item.id)}" title="Rellena el formulario con ${U.escapeHTML(item.name)}">
            <i class="quick-chip__dot" style="--hue:${U.hueFromString(item.generalTheme)}"></i>
            <span class="quick-chip__name">+ ${U.escapeHTML(item.name)}</span>
            <span class="quick-chip__count">${C.formatTime(item.start)}</span>
          </button>`
      )
      .concat(
        `<button type="button" class="quick-chip quick-chip--more" data-open-recurring>${
          templates.length ? "Editar repetidas" : "+ Crear tarea repetida"
        }</button>`
      )
      .join("");
  }

  function renderRecurringList(templates) {
    $("recurringList").innerHTML = templates.length
      ? templates
          .map(
            (item) => `
          <li class="recurring-item">
            <div class="recurring-item__body">
              <strong>${U.escapeHTML(item.name)}</strong>
              <span>${C.formatRange(item.start, item.end)} · ${U.escapeHTML(
                [item.generalTheme, item.specificTheme].filter(Boolean).join(" / ")
              )}</span>
            </div>
            <button type="button" class="btn btn--ghost btn--sm" data-edit-recurring="${U.escapeHTML(item.id)}">Editar</button>
            <button type="button" class="btn btn--danger-ghost btn--sm" data-remove-recurring="${U.escapeHTML(item.id)}" aria-label="Eliminar ${U.escapeHTML(item.name)}">Eliminar</button>
          </li>`
          )
          .join("")
      : `<li class="library-empty">Aún no tienes tareas repetidas. Crea la primera aquí abajo.</li>`;
  }

  /* ---------- Importar: registros distintos ---------- */

  function tagList(tags, others) {
    const keys = new Set(others.map((tag) => tag.toLocaleLowerCase("es")));
    return tags.length
      ? tags
          .map(
            (tag) =>
              `<span class="merge-tag${keys.has(tag.toLocaleLowerCase("es")) ? "" : " is-only"}">${U.escapeHTML(tag)}</span>`
          )
          .join("")
      : `<span class="merge-empty">Sin etiquetas</span>`;
  }

  function importConflicts(host, conflicts, choices) {
    host.innerHTML = conflicts
      .map((conflict, index) => {
        const choice = choices.get(conflict.id);
        const final = S.resolveConflict(conflict, choice);
        const side = (use, title) => {
          const other = use === "current" ? "incoming" : "current";
          const rows = conflict.fields
            .map(
              (field) =>
                `<span class="merge-side__key">${field.key}</span><span>${U.escapeHTML(field[use] || "(vacío)")}</span>`
            )
            .join("");
          const tags = conflict.tagsDiffer
            ? `<span class="merge-side__key">Etiquetas</span><span class="merge-tags">${tagList(conflict[use].tags, conflict[other].tags)}</span>`
            : "";
          return `
            <label class="merge-side${choice.use === use ? " is-active" : ""}">
              <span class="merge-side__head">
                <input type="radio" name="merge-${index}" value="${use}" data-merge="${index}"${choice.use === use ? " checked" : ""}>
                <strong>${title}</strong>${conflict.newer === use ? "<em>más reciente</em>" : ""}
              </span>
              ${rows}${tags}
            </label>`;
        };

        return `
          <section class="merge">
            <h3>${U.formatShortDate(conflict.current.date)} · ${C.formatTime(conflict.current.start)}</h3>
            <div class="merge__sides">${side("current", "El que ya está")}${side("incoming", "El que viene")}</div>
            ${
              conflict.tagsDiffer
                ? `<label class="merge__join"><input type="checkbox" data-merge-tags="${index}"${choice.joinTags ? " checked" : ""}> Juntar las etiquetas de los dos</label>`
                : ""
            }
            <p class="merge__final"><b>Quedaría:</b> ${C.formatRange(
              final.start,
              final.lunch ? final.end : U.endTime(final.start, final.durationSec)
            )} · ${U.escapeHTML(final.description || final.generalTheme)} <span class="merge-tags">${tagList(final.tags, final.tags)}</span></p>
          </section>`;
      })
      .join("");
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

  // Vista previa bajo las horas del formulario.
  function plan(host, item, result) {
    const lines = [];

    if (item.flexible) {
      const { lunch } = C.plan({ ...item, lunch: item.lunch }, result.entries.filter(C.isFixed));
      const parts = result.own
        .map((entry) => `<span class="plan__part">${entryRange(entry)}</span>`)
        .join("");

      lines.push(
        parts
          ? `<div class="plan__parts">${parts}</div>`
          : '<p class="plan__warn">No queda tiempo libre en ese rango.</p>'
      );
      if (lunch) {
        lines.push(
          `<p>Almuerzo: ${C.formatRange(U.minutesToTime(lunch.start), U.minutesToTime(lunch.end))}</p>`
        );
      }
    }

    for (const block of result.adjusted) {
      lines.push(
        `<p>El bloque de ${C.formatRange(block.start, block.end)} (${U.escapeHTML(entryLabel(block))}) se acomodará solo.</p>`
      );
    }

    for (const pair of result.conflicts.slice(0, 3)) {
      lines.push(`<p class="plan__warn">${U.escapeHTML(conflictText(pair))}</p>`);
    }
    if (result.conflicts.length && !item.flexible) {
      lines.push('<button type="button" class="link" data-use-flex>Ajustar esta entrada a los huecos</button>');
    }

    host.hidden = !lines.length;
    host.innerHTML = lines.join("");
  }

  // Vista previa del texto pegado: cómo queda cada día completo.
  function pastePreview(host, parsed, result) {
    const problems = parsed.problems
      .map((item) => `<li>Línea ${item.line}: ${U.escapeHTML(item.message)}</li>`)
      .join("");
    const conflicts = result
      ? result.conflicts.map((pair) => `<li>${U.escapeHTML(conflictText(pair))}</li>`).join("")
      : "";
    const dates = Array.from(new Set(parsed.items.map((item) => item.date))).sort();

    const days = result
      ? dates
          .map((date) => {
            const entries = result.entries
              .filter((entry) => entry.date === date)
              .sort((a, b) => a.start.localeCompare(b.start));
            const total = U.sumDurations(entries);
            const rows = entries
              .map((entry) => {
                const isNew = result.own.includes(entry);
                return `<li class="${isNew ? "is-new" : ""}"><span>${entryRange(entry)}</span><span>${U.escapeHTML([entry.generalTheme, entryLabel(entry)].join(" · "))}${isNew ? "" : " (ya registrada)"}</span></li>`;
              })
              .join("");
            return `<section><h3>${U.escapeHTML(U.formatLongDate(date))}<span>${U.formatDuration(total)} · ${goalNote(total)}</span></h3><ul class="paste-rows">${rows}</ul></section>`;
          })
          .join("")
      : "";

    host.innerHTML =
      (problems ? `<ul class="paste-problems">${problems}</ul>` : "") +
      (conflicts ? `<ul class="paste-problems paste-problems--warn">${conflicts}</ul>` : "") +
      days;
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

  function themeFieldConfig(type) {
    if (type === "general") {
      return { inputId: "fGeneral", hostId: "generalQuick", label: "tema general" };
    }
    return { inputId: "fSpecific", hostId: "specificQuick", label: "tema específico" };
  }

  function renderThemeTools() {
    const usage = S.getThemeUsage();

    // Las etiquetas tienen su propio selector (tags.js).
    for (const type of ["general", "specific"]) {
      const config = themeFieldConfig(type);
      const input = $(config.inputId);
      const host = $(config.hostId);
      const items = sortedLibrary(type, usage);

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
              return `
                <button type="button" class="quick-chip" data-pick-theme="${type}" data-input="${config.inputId}" data-name="${U.escapeHTML(item.name)}" title="Usar “${U.escapeHTML(item.name)}”">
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

      const values = [input.value.trim()].filter(Boolean);
      const pending = values.filter((value) => !S.libraryHas(type, value));
      const saved = values.length > 0 && pending.length === 0;
      const label = save.querySelector("span");

      save.disabled = !values.length || saved;
      save.classList.toggle("is-saved", saved);
      save.title = !values.length
        ? `Escribe un ${config.label} para guardarlo en la biblioteca`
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
        const chips = (group) => group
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
        const tickets = isTags ? items.filter((item) => U.isTicket(item.name)) : [];
        const others = items.filter((item) => !tickets.includes(item));

        list.innerHTML = tickets.length
          ? `${others.length ? `<span class="tagbox__title">Generales</span>${chips(others)}` : ""}<span class="tagbox__title">Tickets</span>${chips(tickets)}`
          : chips(items);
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
    addCoveredBlocks(groups);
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

  // Un bloque sin ningún hueco no tiene entradas: hay que mostrarlo para poder editarlo.
  function addCoveredBlocks(groups) {
    const { db, filters } = S.getState();
    if (filters.query.trim() || filters.general !== "all") return;

    const from = S.rangeStart(filters.range);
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
    return !filters.query.trim() && filters.general === "all";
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
            <span>${U.pluralize(count, "entrada", "entradas")}${groupedNote}${isWholeDay() ? ` · ${goalNote(group.total)}` : ""}</span>
          </div>
        </header>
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
    const description = entry.description
      ? `<p class="entry__desc">${U.escapeHTML(entry.description)}</p>`
      : "";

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

  App.Render = {
    importConflicts, all, themeTools: renderThemeTools, library: renderLibrary, plan, pastePreview, conflictText };
})(window);
