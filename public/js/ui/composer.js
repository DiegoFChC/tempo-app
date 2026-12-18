/* ==========================================================================
   Tempo — formulario principal: registrar, tareas repetidas y cronómetro
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const S = App.State;
  const C = App.Schedule;
  const UI = App.UI;
  const { clearInvalid, setTime, setFlex, refreshPlan, bindTimeFields, showError, clearFieldError, saveForm, savedToast, ensureVisible } = App.Form;

  const $ = (id) => document.getElementById(id);

  const MAIN_FIELDS = {
    date: "fDate",
    start: "fStart",
    end: "fEnd",
    lunch: "fLunchTime",
    general: "fGeneral",
  };

  const QUICK_LIMIT = 8;

  let daily = null; // { durationMin } mientras el formulario viene de una tarea repetida

  function init() {
    setFormDefaults();
    bindComposer();
    bindThemeFields();

    $("entryForm").addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        $("entryForm").requestSubmit();
      }
    });
  }

  function render() {
    renderThemeTools();
    renderQuickTasks();
  }

  // Al cambiar de día, el formulario que estaba en "hoy" pasa al nuevo hoy.
  function rollDate(from, to) {
    if ($("fDate").value === from) $("fDate").value = to;
  }

  function updateMainPreview() {
    refreshPlan("f");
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
    clearInvalid("entryForm");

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
    renderThemeTools();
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
        App.RecurringDialog.open();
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

  // Temas del formulario: chips de la biblioteca y guardar el tema escrito.
  function bindThemeFields() {
    document.querySelectorAll(".quick-chips").forEach((host) => {
      host.addEventListener("click", (event) => {
        if (event.target.closest("[data-open-library]")) {
          App.LibraryDialog.open();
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

      input.addEventListener("input", () => renderThemeTools());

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
    renderThemeTools();
    $("fStart").focus();
  }

  // Al mover el inicio de una daily, el fin la sigue hasta que se edite a mano.
  function shiftDailyEnd() {
    const start = C.parseTime($("fStart").value);
    if (!daily || !start) return;
    setTime("fEnd", U.minutesToTime(U.timeToMinutes(start) + daily.durationMin));
  }

  function renderQuickTasks() {
    const host = $("dailyQuick");
    const templates = S.getRecurring();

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

  const THEME_FIELDS = {
    general: { inputId: "fGeneral", hostId: "generalQuick", label: "tema general" },
    specific: { inputId: "fSpecific", hostId: "specificQuick", label: "tema específico" },
  };

  function renderThemeTools() {
    const usage = S.getThemeUsage();

    // Las etiquetas tienen su propio selector (tags.js).
    for (const type of ["general", "specific"]) {
      const config = THEME_FIELDS[type];
      const input = $(config.inputId);
      const host = $(config.hostId);
      const items = S.sortedLibrary(type, usage);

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

  /* ---------- Guardar, reutilizar y cronómetro ---------- */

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

  function reuse(id) {
    const entry = S.getItem(id);
    if (!entry) return;

    daily = null;
    setFlex("f", entry.flexible, entry.lunch);

    clearInvalid("entryForm");
    $("formError").textContent = "";

    $("fDate").value = entry.date || U.todayISO();
    $("fStart").value = "";
    $("fEnd").value = "";
    $("fGeneral").value = entry.generalTheme || "";
    $("fSpecific").value = entry.specificTheme || "";
    $("fDescription").value = entry.description || "";
    App.Tags.set("fTags", entry.tags);

    updateMainPreview();
    renderThemeTools();

    const composer = document.querySelector(".composer");
    if (composer) composer.scrollIntoView({ behavior: "smooth", block: "start" });

    $("fStart").focus();
    UI.toast("Datos cargados. Ajusta la hora y guarda.", "info");
  }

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

  App.Composer = { init, render, refresh: updateMainPreview, rollDate, reuse };
})(window);
