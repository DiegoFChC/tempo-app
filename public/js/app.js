/* ==========================================================================
   Tempo — arranque y eventos de la aplicación
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const S = App.State;
  const C = App.Schedule;
  const R = App.Render;
  const T = App.Timer;
  const UI = App.UI;

  const $ = (id) => document.getElementById(id);

  const MAIN_FIELDS = {
    date: "fDate",
    start: "fStart",
    end: "fEnd",
    lunch: "fLunchTime",
    general: "fGeneral",
  };

  const EDIT_FIELDS = {
    date: "eDate",
    start: "eStart",
    end: "eEnd",
    lunch: "eLunchTime",
    general: "eGeneral",
  };

  // Prefijo de los campos de cada formulario y su etiqueta de duración.
  const BADGES = { f: "durationPreview", e: "eDuration" };

  let daily = null; // { durationMin } mientras el formulario viene de una daily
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
    App.Tags.init();

    setFormDefaults();
    bindComposer();
    bindPaste();
    bindRecurring();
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
      App.Tags.refresh();
      renderSyncStatus();
      updateMainPreview();
      if (editingId) refreshPlan("e");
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
    const [time, half] = C.formatTime(U.currentTime()).split(" ");
    $("liveClock").textContent = time;
    $("liveSeconds").textContent = `:${U.pad2(now.getSeconds())} ${half}`;

    const today = U.todayISO();
    if (today !== clockDate) {
      if ($("fDate").value === clockDate) $("fDate").value = today;
      clockDate = today;
      R.all();
    }
  }

  /* ---------- Formulario principal ---------- */

  function setTime(id, value) {
    $(id).value = value ? C.formatTime(value) : "";
  }

  function readTimes(prefix) {
    const start = C.parseTime($(`${prefix}Start`).value);
    return { start, end: C.parseEndTime($(`${prefix}End`).value, start) };
  }

  function readLunch(prefix) {
    const choice = $(`${prefix}Lunch`).value;
    return choice === "custom" ? C.parseTime($(`${prefix}LunchTime`).value) : choice;
  }

  function setFlex(prefix, flexible, lunch = "auto") {
    const select = $(`${prefix}Lunch`);
    const known = Array.from(select.options).some((option) => option.value === lunch);

    $(`${prefix}Flex`).checked = flexible;
    select.value = known ? lunch : "custom";
    setTime(`${prefix}LunchTime`, known ? "" : lunch);
  }

  function readForm(prefix) {
    return {
      date: $(`${prefix}Date`).value,
      ...readTimes(prefix),
      flexible: $(`${prefix}Flex`).checked,
      lunch: readLunch(prefix),
      generalTheme: $(`${prefix}General`).value.trim(),
      specificTheme: $(`${prefix}Specific`).value.trim(),
      description: $(`${prefix}Description`).value.trim(),
      tags: App.Tags.peek(`${prefix}Tags`),
    };
  }

  // Conserva la duración exacta (con segundos o cruzando medianoche) si no se tocaron las horas.
  function withDuration(prefix, item) {
    const untouched =
      prefix === "e" &&
      editOriginal &&
      !editOriginal.flexible &&
      ["date", "start", "end"].every((key) => item[key] === editOriginal[key]);

    return {
      ...item,
      durationSec: untouched
        ? editOriginal.durationSec
        : (U.timeToMinutes(item.end) - U.timeToMinutes(item.start)) * 60,
    };
  }

  function refreshPlan(prefix) {
    const item = withDuration(prefix, readForm(prefix));
    const badge = $(BADGES[prefix]);
    const host = $(`${prefix}Plan`);

    $(`${prefix}LunchField`).hidden = !item.flexible;
    $(`${prefix}LunchTime`).hidden = $(`${prefix}Lunch`).value !== "custom";
    badge.classList.remove("is-valid", "is-invalid");

    const empty = !$(`${prefix}Start`).value.trim() || !$(`${prefix}End`).value.trim();
    const usable =
      item.start && item.end && item.durationSec > 0 && (!item.flexible || item.end > item.start);

    if (empty || !usable) {
      badge.textContent = empty ? "—" : "Horas no válidas";
      badge.classList.toggle("is-invalid", !empty);
      host.hidden = true;
      return;
    }

    const ready = U.isValidISODate(item.date) && (!item.flexible || item.lunch);
    const result = ready ? S.simulate([item], prefix === "e" ? editingId : null) : null;

    if (!result) {
      badge.textContent = "—";
      host.hidden = true;
      return;
    }

    badge.textContent = U.formatDuration(U.sumDurations(result.own));
    badge.classList.add(result.own.length ? "is-valid" : "is-invalid");
    R.plan(host, item, result);
  }

  function updateMainPreview() {
    refreshPlan("f");
  }

  function bindTimeFields(prefix) {
    for (const name of ["Start", "End", "LunchTime"]) {
      const input = $(`${prefix}${name}`);
      input.addEventListener("input", () => refreshPlan(prefix));
      input.addEventListener("focus", () => input.select());
      // Al salir, muestra cómo se entendió la hora: "5" pasa a "5:00 PM".
      input.addEventListener("change", () => {
        const value = name === "End" ? readTimes(prefix).end : C.parseTime(input.value);
        if (value) input.value = C.formatTime(value);
        refreshPlan(prefix);
      });
    }

    for (const name of ["Date", "Flex", "Lunch"]) {
      $(`${prefix}${name}`).addEventListener("change", () => {
        refreshPlan(prefix);
        if (name === "Lunch" && $(`${prefix}Lunch`).value === "custom") $(`${prefix}LunchTime`).focus();
      });
    }

    $(`${prefix}Plan`).addEventListener("click", (event) => {
      if (!event.target.closest("[data-use-flex]")) return;
      $(`${prefix}Flex`).checked = true;
      refreshPlan(prefix);
    });
  }

  function setFormDefaults() {
    $("fDate").value = U.todayISO();
    setTime("fStart", U.roundedCurrentTime(5));
    setTime("fEnd", "");
    setFlex("f", false);
    updateMainPreview();
  }

  // Conserva la fecha y sigue donde terminó la anterior: así se registra un día de corrido.
  function resetComposer(nextStart) {
    $("entryForm")
      .querySelectorAll(".is-invalid")
      .forEach((element) => element.classList.remove("is-invalid"));

    daily = null;
    $("formError").textContent = "";
    setTime("fStart", nextStart || U.roundedCurrentTime(5));
    setTime("fEnd", "");
    setFlex("f", false);
    $("fGeneral").value = "";
    $("fSpecific").value = "";
    $("fDescription").value = "";
    App.Tags.set("fTags", []);

    updateMainPreview();
    R.themeTools();
    $("fGeneral").focus();
  }

  function bindComposer() {
    $("entryForm").addEventListener("submit", handleManualSave);
    $("entryForm").addEventListener("input", (event) => clearFieldError(event, "formError"));
    // Antes de bindTimeFields: la vista previa debe ver ya el fin desplazado.
    $("fStart").addEventListener("input", shiftDailyEnd);
    $("fEnd").addEventListener("input", () => {
      daily = null;
    });
    $("fDate").addEventListener("change", () => {
      if (daily) $("fDescription").value = dailyDescription($("fDescription").value);
    });
    bindTimeFields("f");
    $("dailyQuick").addEventListener("click", (event) => {
      if (event.target.closest("[data-open-recurring]")) {
        openRecurring();
        return;
      }
      const button = event.target.closest("[data-daily]");
      if (button) fillDaily(button.dataset.daily);
    });
    $("goalInput").addEventListener("change", (event) => {
      if (!S.setDailyGoal(event.target.value)) event.target.value = S.getState().goalHours;
    });
    $("startTimerBtn").addEventListener("click", handleStartTimer);
    $("stopTimerBtn").addEventListener("click", handleStopTimer);
    $("cancelTimerBtn").addEventListener("click", handleCancelTimer);
  }

  /* ---------- Tareas repetidas ---------- */

  // "Reunion daily 14-12" pasa a llevar el día y mes del formulario.
  function dailyDescription(text) {
    const [, month, day] = ($("fDate").value || U.todayISO()).split("-");
    return text.replace(/\b\d{1,2}([-/])\d{1,2}\b/, `${day}$1${month}`);
  }

  function fillDaily(id) {
    const entry = S.getRecurring().find((item) => item.id === id);
    if (!entry) return;

    daily = { durationMin: U.timeToMinutes(entry.end) - U.timeToMinutes(entry.start) };
    $("formError").textContent = "";
    setTime("fStart", entry.start);
    setTime("fEnd", entry.end);
    setFlex("f", false);
    $("fGeneral").value = entry.generalTheme;
    $("fSpecific").value = entry.specificTheme;
    $("fDescription").value = dailyDescription(entry.description);
    App.Tags.set("fTags", entry.tags);

    updateMainPreview();
    R.themeTools();
    $("fStart").focus();
  }

  // Al mover el inicio de una daily, el fin la sigue hasta que se edite a mano.
  function shiftDailyEnd() {
    const start = C.parseTime($("fStart").value);
    if (!daily || !start) return;
    setTime("fEnd", U.minutesToTime(U.timeToMinutes(start) + daily.durationMin));
  }

  const RECURRING_FIELDS = { name: "rName", start: "rStart", end: "rEnd", general: "rGeneral" };
  let recurringId = null;

  // Sin id, el formulario queda listo para crear una nueva.
  function editRecurring(id) {
    const item = S.getRecurring().find((entry) => entry.id === id);
    recurringId = item ? item.id : null;

    $("recurringFormTitle").textContent = item ? `Editar “${item.name}”` : "Nueva tarea repetida";
    $("recurringSaveBtn").textContent = item ? "Guardar cambios" : "Crear tarea";
    $("recurringCancelBtn").hidden = !item;
    $("rName").value = item ? item.name : "";
    setTime("rStart", item && item.start);
    setTime("rEnd", item && item.end);
    $("rGeneral").value = item ? item.generalTheme : "";
    $("rSpecific").value = item ? item.specificTheme : "";
    $("rDescription").value = item ? item.description : "";
    App.Tags.set("rTags", item ? item.tags : []);
    $("recurringError").textContent = "";
    $("recurringForm")
      .querySelectorAll(".is-invalid")
      .forEach((element) => element.classList.remove("is-invalid"));
  }

  function openRecurring() {
    editRecurring(null);
    const dialog = $("recurringDialog");
    if (!dialog.open) dialog.showModal();
  }

  function bindRecurring() {
    const dialog = $("recurringDialog");

    dialog.addEventListener("click", async (event) => {
      if (event.target === dialog) {
        dialog.close();
        return;
      }

      const edit = event.target.closest("[data-edit-recurring]");
      if (edit) {
        editRecurring(edit.dataset.editRecurring);
        $("rName").focus();
        return;
      }

      const remove = event.target.closest("[data-remove-recurring]");
      if (!remove) return;

      const id = remove.dataset.removeRecurring;
      const item = S.getRecurring().find((entry) => entry.id === id);
      const ok = await UI.confirm({
        title: "Eliminar tarea repetida",
        message: `Se quitará “${item.name}” de tus tareas repetidas. Lo que ya registraste no cambia.`,
        confirmLabel: "Eliminar",
        danger: true,
      });
      if (!ok) return;
      S.removeRecurring(id);
      if (recurringId === id) editRecurring(null);
    });

    for (const id of ["rStart", "rEnd"]) {
      $(id).addEventListener("change", () => {
        const times = readTimes("r");
        const value = id === "rStart" ? times.start : times.end;
        if (value) setTime(id, value);
      });
    }

    $("recurringCancelBtn").addEventListener("click", () => editRecurring(null));
    $("recurringForm").addEventListener("input", (event) => clearFieldError(event, "recurringError"));
    $("recurringForm").addEventListener("submit", (event) => {
      event.preventDefault();

      const data = {
        name: $("rName").value.trim(),
        ...readTimes("r"),
        generalTheme: $("rGeneral").value.trim(),
        specificTheme: $("rSpecific").value.trim(),
        description: $("rDescription").value.trim(),
        tags: App.Tags.get("rTags"),
      };
      const problem = data.name
        ? validateEntry({ ...data, date: U.todayISO() })
        : { field: "name", message: "Ponle un nombre, por ejemplo: Reunión con Andrés." };

      if (problem) {
        showError("recurringError", RECURRING_FIELDS, problem.field, problem.message);
        return;
      }

      const editing = Boolean(recurringId);
      S.saveRecurring(data, recurringId);
      UI.toast(editing ? "Tarea repetida actualizada." : "Tarea repetida creada.");
      editRecurring(null);
    });
  }

  /* ---------- Pegar texto ---------- */

  const PASTE_EXAMPLE = [
    "almuerzo 1pm",
    "8:00-8:20am | Onix interno | Reuniones | Reunion daily | #Daily",
    "9:30-9:45am | PayComp | Reuniones | Reunion daily | #Daily",
    "8am-5pm* | PayComp | Desarrollo de tareas Jira | Ajustes del módulo | #Jira #Backend",
  ];

  function readPaste() {
    const parsed = App.Paste.parse($("pasteInput").value, $("fDate").value || U.todayISO());
    const names = S.getThemeNames();
    const known = (list, name) =>
      list.find((item) => item.toLocaleLowerCase("es") === name.toLocaleLowerCase("es")) || name;

    // "paycomp" y "PayComp" deben ser el mismo tema.
    for (const item of parsed.items) {
      item.generalTheme = known(names.general, item.generalTheme);
      item.specificTheme = known(names.specific, item.specificTheme);
      item.tags = item.tags.map((tag) => known(names.tags, tag));
    }

    return { parsed, result: parsed.items.length ? S.simulate(parsed.items) : null };
  }

  function refreshPaste() {
    const { parsed, result } = readPaste();
    const button = $("pasteSaveBtn");

    R.pastePreview($("pastePreview"), parsed, result);
    button.disabled = !result || parsed.problems.length > 0;
    button.textContent = !parsed.items.length
      ? "Guardar"
      : result && result.conflicts.length
        ? "Guardar con cruces"
        : `Guardar ${U.pluralize(parsed.items.length, "registro", "registros")}`;
  }

  function bindPaste() {
    const dialog = $("pasteDialog");

    $("pasteBtn").addEventListener("click", () => {
      refreshPaste();
      dialog.showModal();
      $("pasteInput").focus();
    });
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) dialog.close();
    });
    $("pasteInput").addEventListener("input", refreshPaste);
    $("pasteExampleBtn").addEventListener("click", () => {
      const [year, month, day] = ($("fDate").value || U.todayISO()).split("-");
      const example = [`${day}/${month}/${year}`, ...PASTE_EXAMPLE].join("\n");
      const current = $("pasteInput").value.trim();
      $("pasteInput").value = current ? `${current}\n\n${example}` : example;
      refreshPaste();
      $("pasteInput").focus();
    });
    $("pasteForm").addEventListener("submit", (event) => {
      event.preventDefault();
      const { parsed } = readPaste();
      if (!parsed.items.length || parsed.problems.length) return;
      if (!S.saveItems(parsed.items)) return;

      dialog.close();
      $("pasteInput").value = "";
      savedToast(`${U.pluralize(parsed.items.length, "registro guardado", "registros guardados")}.`);
      ensureVisible(parsed.items.map((item) => item.date).sort()[0]);
    });
  }

  function savedToast(message) {
    // Solo se puede deshacer lo último: los botones anteriores ya no valen.
    document.querySelectorAll(".toast .link").forEach((button) => button.remove());
    UI.toast(message, "success", 7000, {
      label: "Deshacer",
      onClick: () =>
        S.undo()
          ? UI.toast("Cambio deshecho.", "info")
          : UI.toast("Ya no se puede deshacer: hubo cambios después.", "info"),
    });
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

        input.value = chip.dataset.name;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.focus();
      });
    });

    document.querySelectorAll("[data-save-theme]").forEach((button) => {
      button.addEventListener("click", () => saveThemeFromInput(button));
    });

    ["fGeneral", "fSpecific"].forEach((id) => {
      const input = $(id);

      input.addEventListener("input", () => R.themeTools());

      const type = id === "fGeneral" ? "general" : "specific";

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
      App.Tags.rename(oldName, newName);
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

  function validateEntry(data, options = {}) {
    if (!U.isValidISODate(data.date)) {
      return { field: "date", message: "Elige una fecha válida." };
    }

    const start = U.timeToMinutes(data.start);
    const end = U.timeToMinutes(data.end);

    if (start === null) {
      return { field: "start", message: "Indica la hora de inicio, por ejemplo: 8:00 AM." };
    }

    if (end === null) {
      return { field: "end", message: "Indica la hora de fin, por ejemplo: 5:00 PM." };
    }

    if (data.flexible && !data.lunch) {
      return { field: "lunch", message: "Indica la hora del almuerzo." };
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

  // Valida, pregunta si hay cruces y guarda. Devuelve el resultado o null.
  async function saveForm(prefix, errorId, fields) {
    $(errorId).textContent = "";

    const replaceId = prefix === "e" ? editingId : null;
    App.Tags.get(`${prefix}Tags`); // Confirma la etiqueta que se estaba escribiendo.
    const item = withDuration(prefix, readForm(prefix));
    // Solo una entrada existente sin tocar puede cruzar medianoche (viene del cronómetro).
    const problem = validateEntry(item, { allowWrap: !item.flexible && item.durationSec > 0 });

    if (problem) {
      showError(errorId, fields, problem.field, problem.message);
      return null;
    }

    const preview = S.simulate([item], replaceId);
    if (!preview || !preview.own.length) {
      $(errorId).textContent = preview
        ? "No queda tiempo libre en ese rango: ya está ocupado por otras entradas."
        : "No se pudo guardar la entrada. Revisa los datos.";
      return null;
    }

    if (preview.conflicts.length) {
      const ok = await UI.confirm({
        title: "Hay horas que se cruzan",
        message: `${R.conflictText(preview.conflicts[0])}. Ese tiempo se contaría doble.`,
        confirmLabel: "Guardar igual",
      });
      if (!ok) return null;
    }

    const result = S.saveItems([item], replaceId);
    return result && { ...result, item };
  }

  async function handleManualSave(event) {
    event.preventDefault();

    const result = await saveForm("f", "formError", MAIN_FIELDS);
    if (!result) return;

    const total = U.formatDuration(U.sumDurations(result.own));
    savedToast(
      result.item.flexible
        ? `Bloque guardado · ${total} en ${U.pluralize(result.own.length, "parte", "partes")}`
        : `Entrada guardada · ${total}${result.adjusted.length ? " · bloque reacomodado" : ""}`
    );

    resetComposer(result.item.flexible ? "" : result.item.end);
    ensureVisible(result.item.date);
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
      tags: App.Tags.get("fTags"),
    });

    UI.toast("Temporizador en marcha.", "info");
  }

  function handleStopTimer() {
    const entry = S.stopTimer();
    if (!entry) return;

    UI.toast(`Tiempo guardado · ${U.formatDuration(entry.durationSec)}`);
    ensureVisible(entry.date);

    $("fDate").value = U.todayISO();
    daily = null;
    setTime("fStart", U.currentTime());
    setTime("fEnd", "");
    $("fDescription").value = "";
    App.Tags.set("fTags", []);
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
      if (action === "make-flex") openEdit(button.dataset.id, true);
      if (action === "delete") requestDelete(button.dataset.id);
      if (action === "reset-filters") S.resetFilters();
    });
  }

  /* ---------- Edición ---------- */

  function openEdit(id, makeFlexible) {
    const item = S.getItem(id);
    if (!item) return;

    editingId = item.id;
    editOriginal = item;

    $("editTitle").textContent = item.flexible ? "Editar bloque ajustable" : "Editar entrada";
    $("editSubtitle").textContent = item.flexible
      ? "Los cambios se aplican a todas las partes del bloque."
      : "Ajusta los detalles del registro.";
    $("eDate").value = item.date;
    setTime("eStart", item.start);
    setTime("eEnd", item.end);
    setFlex("e", item.flexible || Boolean(makeFlexible), item.lunch);
    $("eGeneral").value = item.generalTheme;
    $("eSpecific").value = item.specificTheme;
    $("eDescription").value = item.description;
    App.Tags.set("eTags", item.tags);
    $("editError").textContent = "";
    $("editForm")
      .querySelectorAll(".is-invalid")
      .forEach((element) => element.classList.remove("is-invalid"));

    refreshPlan("e");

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
    bindTimeFields("e");

    $("deleteEntryBtn").addEventListener("click", () => {
      const id = editingId;
      dialog.close();
      if (id) requestDelete(id);
    });
  }

  async function handleEditSave(event) {
    event.preventDefault();
    if (!editingId) return;

    const result = await saveForm("e", "editError", EDIT_FIELDS);
    if (!result) return;

    $("editDialog").close();
    savedToast(result.adjusted.length ? "Cambios guardados · bloque reacomodado" : "Cambios guardados.");
    ensureVisible(result.item.date);
  }

  function reuseEntry(id) {
    const entry = S.getItem(id);
    if (!entry) return;

    daily = null;
    setFlex("f", entry.flexible, entry.lunch);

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
    App.Tags.set("fTags", entry.tags);

    updateMainPreview();
    R.themeTools();

    const composer = document.querySelector(".composer");
    if (composer) composer.scrollIntoView({ behavior: "smooth", block: "start" });

    $("fStart").focus();
    UI.toast("Datos cargados. Ajusta la hora y guarda.", "info");
  }

  async function requestDelete(id) {
    const entry = S.getItem(id);
    if (!entry) return;

    const label = entry.generalTheme || entry.specificTheme || "esta entrada";
    const ok = await UI.confirm({
      title: entry.flexible ? "Eliminar bloque" : "Eliminar entrada",
      message: entry.flexible
        ? `Se eliminará el bloque completo de ${C.formatRange(entry.start, entry.end)} (“${label}”) del ${U.formatShortDate(entry.date)}, con todas sus partes.`
        : `Se eliminará “${label}” del ${U.formatShortDate(entry.date)}.`,
      confirmLabel: "Eliminar",
      danger: true,
    });

    if (!ok) return;

    S.deleteItem(id);
    savedToast(entry.flexible ? "Bloque eliminado." : "Entrada eliminada.");
  }

  /* ---------- Datos: exportar, importar, borrar ---------- */

  function bindDataActions() {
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

  let pendingImport = null;

  const PERIODS = [
    ["all", "Todo el historial"],
    ["today", "Hoy"],
    ["7d", "Últimos 7 días"],
    ["30d", "Últimos 30 días"],
    ["day", "Un día"],
    ["range", "Rango de fechas"],
  ];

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
    const render = () => R.importConflicts($("mergeList"), conflicts, choices);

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
      const t = C.formatTime(`${lastSavedAt.getHours()}:${U.pad2(lastSavedAt.getMinutes())}`);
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
      let incoming = App.Storage.parseImport(text);
      const incomingThemes =
        incoming.library.general.length +
        incoming.library.specific.length +
        (incoming.library.tags || []).length;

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
