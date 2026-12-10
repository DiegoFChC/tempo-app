/* ==========================================================================
   Tempo — arranque y eventos de la aplicación
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const S = App.State;
  const R = App.Render;
  const T = App.Timer;
  const UI = App.UI;

  const $ = (id) => document.getElementById(id);

  const MAIN_FIELDS = {
    date: "fDate",
    start: "fStart",
    end: "fEnd",
    general: "fGeneral",
  };

  const EDIT_FIELDS = {
    date: "eDate",
    start: "eStart",
    end: "eEnd",
    general: "eGeneral",
  };

  let editingId = null;
  let editOriginal = null;
  let themeEditing = null;
  let lastSavedDbAt = null;
  let clockDate = U.todayISO();

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    await S.init();
    UI.init();
    T.init();

    setFormDefaults();
    bindComposer();
    bindThemeLibrary();
    bindFilters();
    bindLog();
    bindDataActions();
    bindEditDialog();
    bindThemeEditor();
    bindKeyboard();
    bindServerSync();

    S.subscribe(() => {
      R.all();
      renderSyncStatus();
    });

    lastSavedDbAt = S.getState().db.updatedAt;
    R.all();
    renderSyncStatus();
    startClock();

    if (!S.getState().storageAvailable) {
      UI.toast(
        "No se pudo conectar con el servidor. Revisa que el contenedor esté corriendo.",
        "error",
        8000
      );
    }

    global.addEventListener("tempo:storage-error", () => {
      renderSyncStatus();
      UI.toast(
        "No se pudo guardar en el servidor. Revisa la conexión y vuelve a intentar.",
        "error",
        7000
      );
    });
  }

  /* ---------- Reloj y fecha ---------- */

  function startClock() {
    updateClock();
    global.setInterval(updateClock, 1000);
  }

  function updateClock() {
    const now = new Date();
    $("liveClock").textContent = `${U.pad2(now.getHours())}:${U.pad2(now.getMinutes())}`;
    $("liveSeconds").textContent = `:${U.pad2(now.getSeconds())}`;

    const today = U.todayISO();
    if (today !== clockDate) {
      clockDate = today;
      R.all();
    }
  }

  /* ---------- Formulario principal ---------- */

  function setFormDefaults() {
    $("fDate").value = U.todayISO();
    $("fStart").value = U.roundedCurrentTime(5);
    $("fEnd").value = "";
    updatePreview($("fStart"), $("fEnd"), $("durationPreview"));
  }

  function resetComposer() {
    $("entryForm")
      .querySelectorAll(".is-invalid")
      .forEach((element) => element.classList.remove("is-invalid"));

    $("formError").textContent = "";
    $("fDate").value = U.todayISO();
    $("fStart").value = U.roundedCurrentTime(5);
    $("fEnd").value = "";
    $("fGeneral").value = "";
    $("fSpecific").value = "";
    $("fDescription").value = "";
    $("fTags").value = "";

    updateMainPreview();
    R.themeTools();
    $("fGeneral").focus();
  }

  function bindComposer() {
    $("entryForm").addEventListener("submit", handleManualSave);
    $("entryForm").addEventListener("input", (event) => clearFieldError(event, "formError"));
    $("fStart").addEventListener("input", updateMainPreview);
    $("fEnd").addEventListener("input", updateMainPreview);
    $("startTimerBtn").addEventListener("click", handleStartTimer);
    $("stopTimerBtn").addEventListener("click", handleStopTimer);
    $("cancelTimerBtn").addEventListener("click", handleCancelTimer);
  }

  function updateMainPreview() {
    updatePreview($("fStart"), $("fEnd"), $("durationPreview"));
  }

  function updatePreview(startInput, endInput, badge) {
    const start = U.timeToMinutes(startInput.value);
    const end = U.timeToMinutes(endInput.value);

    badge.classList.remove("is-valid", "is-invalid");

    if (!startInput.value || !endInput.value) {
      badge.textContent = "—";
      return null;
    }

    if (start === null || end === null || end <= start) {
      badge.textContent = "Horas no válidas";
      badge.classList.add("is-invalid");
      return null;
    }

    const seconds = (end - start) * 60;
    badge.textContent = U.formatDuration(seconds);
    badge.classList.add("is-valid");
    return seconds;
  }

  /* ---------- Biblioteca de temas ---------- */

  function bindThemeLibrary() {
    $("libraryBtn").addEventListener("click", openLibrary);

    const dialog = $("libraryDialog");

    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) {
        dialog.close();
        return;
      }

      const edit = event.target.closest("[data-edit-theme]");
      if (edit) {
        openThemeEditor(edit.dataset.editTheme, edit.dataset.name);
        return;
      }

      const remove = event.target.closest("[data-remove-theme]");
      if (remove) {
        if (S.removeTheme(remove.dataset.removeTheme, remove.dataset.name)) {
          UI.toast("Tema quitado de la biblioteca.", "info");
        }
        return;
      }

      const addUsed = event.target.closest("[data-add-used]");
      if (addUsed) {
        addUsedThemes(addUsed.dataset.addUsed);
      }
    });

    dialog.querySelectorAll("[data-library-form]").forEach((form) => {
      form.addEventListener("submit", (event) => {
        event.preventDefault();
        addThemeFromInput(form.dataset.libraryForm);
      });
    });

    $("clearLibraryBtn").addEventListener("click", clearLibrary);

    document.querySelectorAll(".quick-chips").forEach((host) => {
      host.addEventListener("click", (event) => {
        if (event.target.closest("[data-open-library]")) {
          openLibrary();
          return;
        }

        const chip = event.target.closest("[data-pick-theme]");
        if (!chip) return;

        const input = $(chip.dataset.input);
        if (!input) return;

        if (chip.dataset.pickTheme === "tags") {
          const name = chip.dataset.name;
          const key = name.trim().toLocaleLowerCase("es");
          const current = parseTagsInput(input.value);
          const exists = current.some((tag) => tag.toLocaleLowerCase("es") === key);
          const next = exists
            ? current.filter((tag) => tag.toLocaleLowerCase("es") !== key)
            : current.concat(name);

          input.value = next.join(", ");
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.focus();
          return;
        }

        input.value = chip.dataset.name;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.focus();
      });
    });

    document.querySelectorAll("[data-save-theme]").forEach((button) => {
      button.addEventListener("click", () => saveThemeFromInput(button));
    });

    ["fGeneral", "fSpecific", "fTags"].forEach((id) => {
      const input = $(id);

      input.addEventListener("input", () => R.themeTools());

      const type = id === "fGeneral" ? "general" : id === "fSpecific" ? "specific" : "tags";

      // Enter guarda en la biblioteca en lugar de enviar y reiniciar el
      // formulario de la entrada. Ctrl/Cmd + Enter sigue guardando la entrada.
      input.addEventListener("keydown", (event) => {
        if (
          event.key !== "Enter" ||
          event.isComposing ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey
        ) {
          return;
        }

        event.preventDefault();

        if (type === "tags") {
          if (!parseTagsInput(input.value).length) return;
          const button = document.querySelector('[data-save-theme="tags"]');
          if (button) saveThemeFromInput(button);
          return;
        }

        const name = input.value.trim();
        if (!name) return;

        if (S.libraryHas(type, name)) {
          UI.toast("Ese tema ya está guardado.", "info");
          return;
        }

        const button = document.querySelector(`[data-save-theme="${type}"]`);
        if (button) saveThemeFromInput(button);
      });
    });
  }

  function openLibrary() {
    const dialog = $("libraryDialog");

    R.library();
    if (!dialog.open) dialog.showModal();

    const input = $("generalLibraryInput");
    if (input) {
      input.focus();
      input.select();
    }
  }

  function addThemeFromInput(type) {
    const inputId =
      type === "general"
        ? "generalLibraryInput"
        : type === "specific"
          ? "specificLibraryInput"
          : "tagsLibraryInput";
    const input = $(inputId);
    if (!input) return;

    if (type === "tags") {
      const names = parseTagsInput(input.value);

      if (!names.length) {
        input.focus();
        return;
      }

      const result = S.addThemes("tags", names);

      if (result.added) {
        UI.toast(
          `${U.pluralize(result.added, "etiqueta añadida", "etiquetas añadidas")} a la biblioteca.`
        );
      } else if (result.skipped) {
        UI.toast("Esas etiquetas ya están en la biblioteca.", "info");
      }

      if (result.limited) {
        UI.toast("La biblioteca alcanzó el límite de 200 etiquetas.", "error");
      }

      input.value = "";
      input.focus();
      return;
    }

    const name = input.value.trim();

    if (!name) {
      input.focus();
      return;
    }

    const result = S.addTheme(type, name);

    if (result.added) {
      input.value = "";
      UI.toast(`“${result.name}” añadido a la biblioteca.`);
    } else if (result.exists) {
      UI.toast(`“${result.name}” ya está en la biblioteca.`, "info");
    } else if (result.limited) {
      UI.toast("La biblioteca alcanzó el límite de 200 temas.", "error");
    }

    input.focus();
  }

  function addUsedThemes(type) {
    const names = S.usedThemesNotSaved(type);
    if (!names.length) return;

    const result = S.addThemes(type, names);

    if (result.added) {
      UI.toast(
        `${U.pluralize(result.added, "tema añadido", "temas añadidos")} a la biblioteca.`
      );
    }

    if (result.limited) {
      UI.toast("La biblioteca alcanzó el límite de 200 temas.", "error");
    }
  }

  function saveThemeFromInput(button) {
    const type = button.dataset.saveTheme;
    const input = $(button.dataset.input);
    if (!input) return;

    if (type === "tags") {
      const names = parseTagsInput(input.value);

      if (!names.length) {
        input.focus();
        return;
      }

      const pending = names.filter((name) => !S.libraryHas("tags", name));

      if (!pending.length) {
        UI.toast("Esas etiquetas ya están guardadas.", "info");
        return;
      }

      const result = S.addThemes("tags", pending);

      if (result.added) {
        UI.toast(
          `${U.pluralize(result.added, "etiqueta guardada", "etiquetas guardadas")} en la biblioteca.`
        );
      }

      if (result.limited) {
        UI.toast("La biblioteca alcanzó el límite de 200 etiquetas.", "error");
      }
      return;
    }

    const name = input.value.trim();

    if (!name) {
      input.focus();
      return;
    }

    const result = S.addTheme(type, name);

    if (result.added) {
      UI.toast(`“${result.name}” guardado en la biblioteca.`);
    } else if (result.exists) {
      UI.toast("Ese tema ya está guardado.", "info");
    } else if (result.limited) {
      UI.toast("La biblioteca alcanzó el límite de 200 temas.", "error");
    }
  }

  function openThemeEditor(type, name) {
    if (type !== "general" && type !== "specific" && type !== "tags") return;

    themeEditing = { type, name };

    $("themeDialogTitle").textContent =
      type === "general"
        ? "Editar tema general"
        : type === "specific"
          ? "Editar tema específico"
          : "Editar etiqueta opcional";
    $("themeDialogMessage").textContent =
      type === "tags"
        ? `Renombra “${name}”. Se actualizarán las entradas que usan esta etiqueta.`
        : `Renombra “${name}”. Se actualizarán las entradas que lo usan.`;
    $("themeDialogError").textContent = "";

    const input = $("themeNameInput");
    input.value = name;
    input.classList.remove("is-invalid");

    const dialog = $("themeDialog");
    if (!dialog.open) dialog.showModal();

    input.focus();
    input.select();
  }

  function bindThemeEditor() {
    const dialog = $("themeDialog");

    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });

    dialog.addEventListener("close", () => {
      themeEditing = null;
      $("themeDialogError").textContent = "";
      $("themeNameInput").classList.remove("is-invalid");
    });

    $("themeForm").addEventListener("submit", handleThemeRename);
    $("themeForm").addEventListener("input", (event) => clearFieldError(event, "themeDialogError"));
  }

  function handleThemeRename(event) {
    event.preventDefault();

    if (!themeEditing) return;

    const input = $("themeNameInput");
    const error = $("themeDialogError");
    const newName = input.value.trim();

    error.textContent = "";
    input.classList.remove("is-invalid");

    if (!newName) {
      error.textContent = "Escribe un nombre para la etiqueta.";
      input.classList.add("is-invalid");
      input.focus();
      return;
    }

    const result = S.renameTheme(themeEditing.type, themeEditing.name, newName);

    if (result.exists) {
      error.textContent = `“${result.name}” ya existe en la biblioteca.`;
      input.classList.add("is-invalid");
      input.focus();
      return;
    }

    if (result.missing) {
      error.textContent = "La etiqueta ya no está en la biblioteca.";
      return;
    }

    if (result.unchanged) {
      dialogClose($("themeDialog"));
      return;
    }

    if (!result.renamed) {
      error.textContent = "No se pudo renombrar la etiqueta.";
      return;
    }

    syncThemeField(themeEditing.type, themeEditing.name, result.name);
    dialogClose($("themeDialog"));

    UI.toast(
      result.entriesUpdated
        ? `Etiqueta renombrada · ${U.pluralize(result.entriesUpdated, "entrada actualizada", "entradas actualizadas")}`
        : "Etiqueta renombrada."
    );
  }

  function syncThemeField(type, oldName, newName) {
    const key = oldName.trim().toLocaleLowerCase("es");

    if (type === "tags") {
      for (const id of ["fTags", "eTags"]) {
        const input = $(id);
        if (!input) continue;

        const tags = parseTagsInput(input.value);
        if (!tags.some((tag) => tag.toLocaleLowerCase("es") === key)) continue;

        const seen = new Set();
        const next = [];
        for (const tag of tags) {
          const value = tag.toLocaleLowerCase("es") === key ? newName : tag;
          const tagKey = value.toLocaleLowerCase("es");
          if (!tagKey || seen.has(tagKey)) continue;
          seen.add(tagKey);
          next.push(value);
        }

        input.value = next.join(", ");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
      return;
    }

    const ids =
      type === "general" ? ["fGeneral", "eGeneral"] : ["fSpecific", "eSpecific"];

    for (const id of ids) {
      const input = $(id);
      if (!input) continue;

      if (input.value.trim().toLocaleLowerCase("es") === key) {
        input.value = newName;
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    }
  }

  function dialogClose(dialog) {
    if (dialog && dialog.open) dialog.close();
  }

  async function clearLibrary() {
    const { general, specific, tags } = S.getLibrary();
    const total = general.length + specific.length + (tags || []).length;
    if (!total) return;

    const ok = await UI.confirm({
      title: "Vaciar biblioteca",
      message: `Se quitarán ${U.pluralize(total, "elemento guardado", "elementos guardados")}. Las entradas del registro no cambian. Esta acción no se puede deshacer.`,
      confirmLabel: "Vaciar",
      danger: true,
    });

    if (!ok) return;

    S.clearLibrary();
    UI.toast("Biblioteca vaciada.", "info");
  }

  function parseTagsInput(value) {
    return String(value || "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
  }

  function tagsToInput(tags) {
    return Array.isArray(tags) ? tags.join(", ") : "";
  }

  function readMainForm() {
    return {
      date: $("fDate").value,
      start: $("fStart").value,
      end: $("fEnd").value,
      generalTheme: $("fGeneral").value.trim(),
      specificTheme: $("fSpecific").value.trim(),
      description: $("fDescription").value.trim(),
      tags: parseTagsInput($("fTags").value),
    };
  }

  function validateEntry(data, options = {}) {
    if (!U.isValidISODate(data.date)) {
      return { field: "date", message: "Elige una fecha válida." };
    }

    const start = U.timeToMinutes(data.start);
    const end = U.timeToMinutes(data.end);

    if (start === null) {
      return { field: "start", message: "Indica la hora de inicio." };
    }

    if (end === null) {
      return { field: "end", message: "Indica la hora de fin." };
    }

    if (!options.allowWrap && end <= start) {
      return { field: "end", message: "La hora de fin debe ser posterior a la de inicio." };
    }

    if (!data.generalTheme) {
      return { field: "general", message: "Añade un tema general, por ejemplo: Trabajo." };
    }

    return null;
  }

  function showError(messageId, fieldIds, field, message) {
    const error = $(messageId);
    if (error) error.textContent = message;

    const input = $(fieldIds[field] || "");
    if (input) {
      input.classList.add("is-invalid");
      input.focus();
    }
  }

  function clearFieldError(event, messageId) {
    const target = event.target;
    if (target && target.classList.contains("input")) {
      target.classList.remove("is-invalid");
    }

    const error = $(messageId);
    if (error) error.textContent = "";
  }

  function handleManualSave(event) {
    event.preventDefault();

    const error = $("formError");
    error.textContent = "";

    const data = readMainForm();
    const problem = validateEntry(data);

    if (problem) {
      showError("formError", MAIN_FIELDS, problem.field, problem.message);
      return;
    }

    const durationSec = (U.timeToMinutes(data.end) - U.timeToMinutes(data.start)) * 60;

    const entry = S.addEntry({
      date: data.date,
      start: data.start,
      durationSec,
      generalTheme: data.generalTheme,
      specificTheme: data.specificTheme,
      description: data.description,
      tags: data.tags,
    });

    if (!entry) {
      $("formError").textContent = "No se pudo guardar la entrada. Revisa los datos.";
      return;
    }

    UI.toast(`Entrada guardada · ${U.formatDuration(entry.durationSec)}`);

    resetComposer();
    ensureVisible(entry.date);
  }

  function ensureVisible(date) {
    const from = S.rangeStart(S.getState().filters.range);
    if (from && date < from) {
      S.setFilter({ range: "all" });
    }
  }

  /* ---------- Cronómetro ---------- */

  function handleStartTimer() {
    $("formError").textContent = "";

    const generalTheme = $("fGeneral").value.trim();
    if (!generalTheme) {
      showError(
        "formError",
        MAIN_FIELDS,
        "general",
        "Añade un tema general antes de iniciar el temporizador."
      );
      return;
    }

    if (S.getActiveTimer()) {
      UI.toast("Ya hay un temporizador en marcha.", "info");
      return;
    }

    S.startTimer({
      generalTheme,
      specificTheme: $("fSpecific").value.trim(),
      description: $("fDescription").value.trim(),
      tags: parseTagsInput($("fTags").value),
    });

    UI.toast("Temporizador en marcha.", "info");
  }

  function handleStopTimer() {
    const entry = S.stopTimer();
    if (!entry) return;

    UI.toast(`Tiempo guardado · ${U.formatDuration(entry.durationSec)}`);
    ensureVisible(entry.date);

    $("fDate").value = U.todayISO();
    $("fStart").value = U.currentTime();
    $("fEnd").value = "";
    $("fDescription").value = "";
    $("fTags").value = "";
    updateMainPreview();
  }

  async function handleCancelTimer() {
    const ok = await UI.confirm({
      title: "¿Descartar el temporizador?",
      message: "El tiempo transcurrido no se guardará.",
      confirmLabel: "Descartar",
      danger: true,
    });

    if (!ok) return;

    S.cancelTimer();
    UI.toast("Temporizador descartado.", "info");
  }

  /* ---------- Filtros y registro ---------- */

  function bindFilters() {
    $("searchInput").addEventListener("input", (event) => {
      S.setFilter({ query: event.target.value });
    });

    $("rangeChips").addEventListener("click", (event) => {
      const button = event.target.closest(".chip");
      if (!button) return;
      S.setFilter({ range: button.dataset.range });
    });

    $("themeFilter").addEventListener("change", (event) => {
      S.setFilter({ general: event.target.value });
    });

    $("groupSameToggle").addEventListener("change", (event) => {
      const enabled = S.setGroupSameDay(event.target.checked);
      UI.toast(
        enabled
          ? "Tareas iguales agrupadas por día."
          : "Agrupación desactivada.",
        "info"
      );
    });
  }

  function bindLog() {
    $("dayList").addEventListener("click", (event) => {
      const button = event.target.closest("button[data-action]");
      if (!button) return;

      const action = button.dataset.action;

      if (action === "toggle-group") {
        S.toggleGroupExpansion(button.dataset.groupKey);
        return;
      }
      if (action === "reuse") reuseEntry(button.dataset.id);
      if (action === "edit") openEdit(button.dataset.id);
      if (action === "delete") requestDelete(button.dataset.id);
      if (action === "reset-filters") S.resetFilters();
    });
  }

  /* ---------- Edición ---------- */

  function openEdit(id) {
    const entry = S.getEntry(id);
    if (!entry) return;

    editingId = id;
    editOriginal = {
      date: entry.date,
      start: entry.start,
      end: U.endTime(entry.start, entry.durationSec),
      durationSec: entry.durationSec,
    };

    $("eDate").value = entry.date;
    $("eStart").value = entry.start;
    $("eEnd").value = editOriginal.end;
    $("eGeneral").value = entry.generalTheme;
    $("eSpecific").value = entry.specificTheme;
    $("eDescription").value = entry.description;
    $("eTags").value = tagsToInput(entry.tags);
    $("editError").textContent = "";

    updatePreview($("eStart"), $("eEnd"), $("eDuration"));

    // Muestra la duración exacta guardada (puede incluir segundos) hasta que
    // el usuario toque las horas.
    $("eDuration").textContent = U.formatDuration(entry.durationSec);
    $("eDuration").classList.remove("is-invalid");
    $("eDuration").classList.add("is-valid");

    const dialog = $("editDialog");
    if (!dialog.open) dialog.showModal();
  }

  function bindEditDialog() {
    const dialog = $("editDialog");

    document.querySelectorAll("[data-close-dialog]").forEach((button) => {
      button.addEventListener("click", () => {
        const owner = button.closest("dialog");
        if (owner) owner.close();
      });
    });

    dialog.addEventListener("close", () => {
      editingId = null;
      editOriginal = null;
    });

    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });

    $("editForm").addEventListener("submit", handleEditSave);
    $("editForm").addEventListener("input", (event) => clearFieldError(event, "editError"));
    $("eStart").addEventListener("input", () => {
      updatePreview($("eStart"), $("eEnd"), $("eDuration"));
    });
    $("eEnd").addEventListener("input", () => {
      updatePreview($("eStart"), $("eEnd"), $("eDuration"));
    });

    $("eDate").addEventListener("change", () => {
      updatePreview($("eStart"), $("eEnd"), $("eDuration"));
    });

    $("deleteEntryBtn").addEventListener("click", () => {
      const id = editingId;
      dialog.close();
      if (id) requestDelete(id);
    });
  }

  function handleEditSave(event) {
    event.preventDefault();

    if (!editingId) return;

    $("editError").textContent = "";

    const data = {
      date: $("eDate").value,
      start: $("eStart").value,
      end: $("eEnd").value,
      generalTheme: $("eGeneral").value.trim(),
      specificTheme: $("eSpecific").value.trim(),
      description: $("eDescription").value.trim(),
      tags: parseTagsInput($("eTags").value),
    };

    const problem = validateEntry(data, {
      allowWrap: Boolean(
        editOriginal &&
          data.date === editOriginal.date &&
          data.start === editOriginal.start &&
          data.end === editOriginal.end
      ),
    });
    if (problem) {
      showError("editError", EDIT_FIELDS, problem.field, problem.message);
      return;
    }

    let durationSec = (U.timeToMinutes(data.end) - U.timeToMinutes(data.start)) * 60;

    if (
      editOriginal &&
      data.date === editOriginal.date &&
      data.start === editOriginal.start &&
      data.end === editOriginal.end
    ) {
      durationSec = editOriginal.durationSec;
    }

    const updated = S.updateEntry(editingId, {
      date: data.date,
      start: data.start,
      durationSec,
      generalTheme: data.generalTheme,
      specificTheme: data.specificTheme,
      description: data.description,
      tags: data.tags,
    });

    if (!updated) {
      $("editError").textContent = "No se pudo actualizar la entrada.";
      return;
    }

    $("editDialog").close();
    UI.toast("Cambios guardados.");
    ensureVisible(updated.date);
  }

  function reuseEntry(id) {
    const entry = S.getEntry(id);
    if (!entry) return;

    $("entryForm")
      .querySelectorAll(".is-invalid")
      .forEach((element) => element.classList.remove("is-invalid"));
    $("formError").textContent = "";

    $("fDate").value = entry.date || U.todayISO();
    $("fStart").value = "";
    $("fEnd").value = "";
    $("fGeneral").value = entry.generalTheme || "";
    $("fSpecific").value = entry.specificTheme || "";
    $("fDescription").value = entry.description || "";
    $("fTags").value = tagsToInput(entry.tags);

    updateMainPreview();
    R.themeTools();

    const composer = document.querySelector(".composer");
    if (composer) composer.scrollIntoView({ behavior: "smooth", block: "start" });

    $("fStart").focus();
    UI.toast("Datos cargados. Ajusta la hora y guarda.", "info");
  }

  async function requestDelete(id) {
    const entry = S.getEntry(id);
    if (!entry) return;

    const label = entry.generalTheme || entry.specificTheme || "esta entrada";
    const ok = await UI.confirm({
      title: "Eliminar entrada",
      message: `Se eliminará “${label}” del ${U.formatShortDate(entry.date)}. Esta acción no se puede deshacer.`,
      confirmLabel: "Eliminar",
      danger: true,
    });

    if (!ok) return;

    S.deleteEntry(id);
    UI.toast("Entrada eliminada.", "info");
  }

  /* ---------- Datos: exportar, importar, borrar ---------- */

  function bindDataActions() {
    $("exportBtn").addEventListener("click", openExportDialog);
    $("exportFootBtn").addEventListener("click", openExportDialog);

    $("importBtn").addEventListener("click", () => $("importFile").click());
    $("importFile").addEventListener("change", importFile);

    $("wipeBtn").addEventListener("click", wipeData);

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

  function openExportDialog() {
    const dialog = $("exportDialog");
    if (!dialog.open) dialog.showModal();
  }

  function runExport(format) {
    const db = S.getState().db;

    try {
      if (format === "csv") {
        App.Storage.downloadCSV(db);
        UI.toast("CSV descargado.");
      } else if (format === "xlsx") {
        App.Storage.downloadXLSX(db);
        UI.toast("Excel descargado.");
      } else {
        App.Storage.downloadJSON(db);
        UI.toast("Copia de seguridad JSON descargada.");
      }

      $("exportDialog").close();
    } catch (error) {
      console.error(error);
      UI.toast("No se pudo exportar el archivo.", "error");
    }
  }

  /* ---------- Estado de sincronización con servidor ---------- */

  function renderSyncStatus() {
    const note = $("fileSyncStatus");
    const label = $("fileSyncLabel");
    const button = $("fileSyncBtn");
    if (!note || !label || !button) return;

    note.classList.remove("is-ok", "is-warn", "is-error");
    button.disabled = false;
    button.title = "Volver a leer los datos del servidor";
    if (!button.dataset.bound) {
      button.dataset.bound = "1";
      button.addEventListener("click", async () => {
        await S.reload();
        UI.toast("Datos actualizados desde el servidor.", "info");
      });
    }
    label.textContent = "Datos en servidor";

    const { storageAvailable, lastSavedAt } = S.getState();
    if (!storageAvailable) {
      note.textContent = "Sin conexión con el servidor.";
      note.classList.add("is-error");
      return;
    }

    if (lastSavedAt) {
      const t = U.pad2(lastSavedAt.getHours()) + ":" + U.pad2(lastSavedAt.getMinutes());
      note.textContent = `Guardado en servidor · ${t}`;
      note.classList.add("is-ok");
    } else {
      note.textContent = "Conectado al servidor.";
      note.classList.add("is-ok");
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
      const incoming = App.Storage.parseImport(text);
      const incomingThemes =
        incoming.library.general.length +
        incoming.library.specific.length +
        (incoming.library.tags || []).length;

      let proceed = true;

      if (!incoming.entries.length && !incoming.activeTimer && !incomingThemes) {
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
        const pieces = [U.pluralize(incoming.entries.length, "entrada", "entradas")];
        if (incomingThemes) {
          pieces.push(U.pluralize(incomingThemes, "elemento guardado", "elementos guardados"));
        }

        proceed = await UI.confirm({
          title: "Importar datos",
          message: `Se combinarán ${pieces.join(" y ")} con los actuales. Si una entrada coincide, se conserva la más reciente.`,
          confirmLabel: "Importar",
        });
      }

      if (!proceed) return;

      const result = S.importDB(incoming);
      let message = `Importación lista · ${result.added} nuevas, ${result.updated} actualizadas`;

      if (result.themesAdded) {
        message += `, ${U.pluralize(result.themesAdded, "elemento añadido", "elementos añadidos")}`;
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

    App.Storage.download(db);
    S.clearEntries();
    UI.toast("Registros borrados. Se descargó una copia de seguridad.", "info", 5000);
  }

  /* ---------- Teclado y sincronización ---------- */

  function bindKeyboard() {
    document.addEventListener("keydown", (event) => {
      const mod = event.metaKey || event.ctrlKey;

      if (mod && event.key.toLowerCase() === "k") {
        event.preventDefault();
        $("searchInput").focus();
        $("searchInput").select();
      }
    });

    $("entryForm").addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        $("entryForm").requestSubmit();
      }
    });

    $("editForm").addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        $("editForm").requestSubmit();
      }
    });
  }

  function bindServerSync() {
    // Refresca al volver a la pestaña (por si se editó desde otro navegador/dispositivo).
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") S.reload();
    });

    global.addEventListener("focus", () => {
      S.reload();
    });
  }
})(window);
