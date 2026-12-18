/* ==========================================================================
   Tempo — datos: exportar, importar (periodo y comparación), borrar y estado del servidor
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const S = App.State;
  const C = App.Schedule;
  const UI = App.UI;

  const $ = (id) => document.getElementById(id);

  let pendingImport = null;

  const PERIODS = [
    ["all", "Todo el historial"],
    ["today", "Hoy"],
    ["7d", "Últimos 7 días"],
    ["30d", "Últimos 30 días"],
    ["day", "Un día"],
    ["range", "Rango de fechas"],
  ];

  function init() {
    bindPeriod("export", () => S.getState().db);
    bindPeriod("import", () => pendingImport);

    $("exportBtn").addEventListener("click", () => openExportDialog());
    // La copia de seguridad siempre parte de todo el historial.
    $("exportFootBtn").addEventListener("click", () => openExportDialog("all"));

    const importDialog = $("importDialog");
    $("importConfirm").addEventListener("click", () => importDialog.close("ok"));
    importDialog.addEventListener("click", (event) => {
      if (event.target === importDialog) importDialog.close();
    });

    const mergeDialog = $("mergeDialog");
    $("mergeConfirm").addEventListener("click", () => mergeDialog.close("ok"));

    $("importBtn").addEventListener("click", () => $("importFile").click());
    $("importFile").addEventListener("change", importFile);

    $("wipeBtn").addEventListener("click", wipeData);

    $("fileSyncBtn").title = "Volver a leer los datos del servidor";
    $("fileSyncBtn").addEventListener("click", async () => {
      await S.reload();
      UI.toast("Datos actualizados desde el servidor.", "info");
    });

    const exportDialog = $("exportDialog");
    exportDialog.addEventListener("click", (event) => {
      if (event.target === exportDialog) {
        exportDialog.close();
        return;
      }

      const option = event.target.closest("[data-export]");
      if (!option) return;
      runExport(option.dataset.export);
    });
  }

  function bindPeriod(prefix, getDB) {
    const today = U.todayISO();
    $(`${prefix}Period`).innerHTML = `
      <label class="field">
        <span class="field__label">Periodo</span>
        <span class="select-wrap">
          <select class="select" id="${prefix}Preset">
            ${PERIODS.map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}
          </select>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
        </span>
      </label>
      <div class="period__dates" id="${prefix}Dates" hidden>
        <label class="field">
          <span class="field__label" id="${prefix}FromLabel">Desde</span>
          <input class="input" type="date" id="${prefix}From" value="${today}">
        </label>
        <label class="field" id="${prefix}ToField">
          <span class="field__label">Hasta</span>
          <input class="input" type="date" id="${prefix}To" value="${today}">
        </label>
      </div>
      <p class="period__summary" id="${prefix}Summary" role="status"></p>`;

    for (const name of ["Preset", "From", "To"]) {
      $(`${prefix}${name}`).addEventListener("change", () => renderPeriod(prefix, getDB()));
    }
  }

  // Fechas elegidas, {} para todo o null si el rango no es válido.
  function readPeriod(prefix) {
    const preset = $(`${prefix}Preset`).value;
    if (preset === "all") return {};
    if (preset !== "day" && preset !== "range") {
      return { from: S.rangeStart(preset), to: U.todayISO() };
    }

    const from = $(`${prefix}From`).value;
    const to = preset === "day" ? from : $(`${prefix}To`).value;
    return U.isValidISODate(from) && U.isValidISODate(to) && from <= to ? { from, to } : null;
  }

  function renderPeriod(prefix, db) {
    const preset = $(`${prefix}Preset`).value;
    $(`${prefix}Dates`).hidden = preset !== "day" && preset !== "range";
    $(`${prefix}ToField`).hidden = preset === "day";
    $(`${prefix}FromLabel`).textContent = preset === "day" ? "Día" : "Desde";

    const period = readPeriod(prefix);
    const count = period && db ? App.Storage.sliceDB(db, period).entries.length : 0;
    $(`${prefix}Summary`).textContent = !period
      ? "Revisa las fechas: “Desde” no puede ser posterior a “Hasta”."
      : count
        ? U.pluralize(count, "entrada", "entradas")
        : "No hay entradas en este periodo.";

    const blocked = !period || (!count && preset !== "all");
    $(`${prefix}Dialog`)
      .querySelectorAll("[data-export], #importConfirm")
      .forEach((button) => {
        button.disabled = blocked;
      });
  }

  // Pregunta qué fechas importar. Devuelve el periodo o null si se cancela.
  function askImportPeriod(incoming) {
    const dialog = $("importDialog");
    pendingImport = incoming;
    $("importPreset").value = "all";
    renderPeriod("import", incoming);
    dialog.returnValue = "";
    dialog.showModal();

    return new Promise((resolve) => {
      dialog.addEventListener(
        "close",
        () => {
          pendingImport = null;
          resolve(dialog.returnValue === "ok" ? readPeriod("import") : null);
        },
        { once: true }
      );
    });
  }

  // Pregunta qué versión dejar de cada registro distinto. Devuelve las elecciones o null.
  function askConflicts({ conflicts, added, same }) {
    const dialog = $("mergeDialog");
    const choices = new Map(
      conflicts.map((conflict) => [conflict.id, { use: conflict.newer, joinTags: false }])
    );
    const render = () => renderConflicts($("mergeList"), conflicts, choices);

    $("mergeSummary").textContent = `${U.pluralize(conflicts.length, "registro distinto", "registros distintos")} · ${same} sin cambios · ${U.pluralize(added.length, "nuevo", "nuevos")}`;
    $("mergeList").onchange = ({ target }) => {
      const index = target.dataset.merge || target.dataset.mergeTags;
      const choice = choices.get(conflicts[index].id);
      if (target.dataset.merge) choice.use = target.value;
      else choice.joinTags = target.checked;
      const selector = target.dataset.merge
        ? `[data-merge="${index}"][value="${target.value}"]`
        : `[data-merge-tags="${index}"]`;
      render();
      $("mergeList").querySelector(selector).focus();
    };
    dialog.querySelectorAll("[data-merge-all]").forEach((button) => {
      button.onclick = () => {
        for (const choice of choices.values()) choice.use = button.dataset.mergeAll;
        render();
      };
    });

    render();
    dialog.returnValue = "";
    dialog.showModal();
    $("mergeList").scrollTop = 0;

    return new Promise((resolve) => {
      dialog.addEventListener(
        "close",
        () => resolve(dialog.returnValue === "ok" ? choices : null),
        { once: true }
      );
    });
  }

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

  function renderConflicts(host, conflicts, choices) {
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

  function openExportDialog(preset) {
    const dialog = $("exportDialog");
    if (preset) $("exportPreset").value = preset;
    renderPeriod("export", S.getState().db);
    if (!dialog.open) dialog.showModal();
  }

  function runExport(format) {
    const db = S.getState().db;
    const period = readPeriod("export");
    if (!period) return;

    try {
      if (format === "csv") {
        App.Export.downloadCSV(db, period);
        UI.toast("CSV descargado.");
      } else if (format === "xlsx") {
        App.Export.downloadXLSX(db, period);
        UI.toast("Excel descargado.");
      } else {
        App.Export.downloadJSON(db, period);
        UI.toast("JSON descargado.");
      }

      $("exportDialog").close();
    } catch (error) {
      console.error(error);
      UI.toast("No se pudo exportar el archivo.", "error");
    }
  }

  async function importFile(event) {
    const input = event.target;
    const file = input.files && input.files[0];
    if (!file) return;

    if (file.size > 8 * 1024 * 1024) {
      UI.toast("El archivo es demasiado grande (máximo 8 MB).", "error");
      input.value = "";
      return;
    }

    try {
      const text = await file.text();
      let incoming = App.Storage.parseImport(text);
      const library = App.Library.library(incoming);
      const incomingThemes = library.general.length + library.specific.length + library.tags.length;

      let proceed = true;

      if (!incoming.entries.length && !incoming.activeTimer && !incomingThemes && !incoming.recurring) {
        const raw = JSON.parse(String(text || "").replace(/^\uFEFF/, ""));
        const rawEntries = Array.isArray(raw)
          ? raw.length
          : Array.isArray(raw?.entries) ? raw.entries.length
          : Array.isArray(raw?.items) ? raw.items.length
          : Array.isArray(raw?.records) ? raw.records.length
          : Array.isArray(raw?.data?.entries) ? raw.data.entries.length
          : 0;
        const hint = rawEntries
          ? `Se detectaron ${rawEntries} entradas, pero ninguna tiene el formato esperado (fecha, inicio y duración/fin).`
          : "No contiene entradas, temporizador ni temas guardados.";
        proceed = await UI.confirm({
          title: rawEntries ? "No se pudieron leer las entradas" : "El archivo está vacío",
          message: hint + " ¿Quieres importarlo de todos modos?",
          confirmLabel: "Importar",
        });
      } else {
        const period = await askImportPeriod(incoming);
        proceed = Boolean(period);
        if (period) incoming = App.Storage.sliceDB(incoming, period);
      }

      if (!proceed) return;

      const comparison = S.compareImport(incoming);
      const choices = comparison.conflicts.length ? await askConflicts(comparison) : new Map();
      if (!choices) return;

      const result = S.importDB(incoming, choices);
      let message = `Importación lista · ${result.added} nuevas, ${result.updated} actualizadas, ${result.same} sin cambios`;

      if (result.themesAdded) {
        message += `, ${U.pluralize(result.themesAdded, "elemento añadido", "elementos añadidos")}`;
      }
      if (result.themesRenamed) {
        message += `, ${U.pluralize(result.themesRenamed, "nombre actualizado", "nombres actualizados")}`;
      }

      UI.toast(message, "success", 5000);
    } catch (error) {
      UI.toast(error.message || "No se pudo importar el archivo.", "error", 6000);
    } finally {
      input.value = "";
    }
  }

  async function wipeData() {
    const db = S.getState().db;

    if (!db.entries.length && !db.activeTimer) {
      UI.toast("No hay registros que borrar.", "info");
      return;
    }

    const count = U.pluralize(db.entries.length, "entrada", "entradas");
    const ok = await UI.confirm({
      title: "Borrar registros",
      message: `Se descargará una copia de seguridad JSON y después se borrarán ${count}. Los temas de la biblioteca se conservan. Esta acción no se puede deshacer.`,
      confirmLabel: "Borrar registros",
      danger: true,
    });

    if (!ok) return;

    App.Export.downloadJSON(db);
    S.clearEntries();
    UI.toast("Registros borrados. Se descargó una copia de seguridad.", "info", 5000);
  }

  /* ---------- Estado de sincronización con servidor ---------- */

  function renderSyncStatus() {
    const note = $("fileSyncStatus");
    note.classList.remove("is-ok", "is-warn", "is-error");

    const { storageAvailable, lastSavedAt } = S.getState();
    if (!storageAvailable) {
      note.textContent = "Sin conexión con el servidor.";
      note.classList.add("is-error");
      return;
    }

    if (lastSavedAt) {
      const t = C.formatTime(`${lastSavedAt.getHours()}:${U.pad2(lastSavedAt.getMinutes())}`);
      note.textContent = `Guardado en servidor · ${t}`;
      note.classList.add("is-ok");
    } else {
      note.textContent = "Conectado al servidor.";
      note.classList.add("is-ok");
    }
  }

  App.DataDialogs = { init, renderSyncStatus };
})(window);
