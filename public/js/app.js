/* ==========================================================================
   Tempo — arranque: conecta los módulos, reloj, filtros y registro
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const S = App.State;
  const C = App.Schedule;
  const R = App.Render;
  const UI = App.UI;

  const $ = (id) => document.getElementById(id);

  let clockDate = U.todayISO();

  document.addEventListener("DOMContentLoaded", init);

  async function init() {
    await S.init();
    UI.init();
    App.Timer.init();
    App.Tags.init();

    App.Composer.init();
    App.PasteDialog.init();
    App.RecurringDialog.init();
    App.LibraryDialog.init();
    bindFilters();
    bindLog();
    App.DataDialogs.init();
    App.Edit.init();
    bindDialogs();
    bindKeyboard();
    bindServerSync();

    S.subscribe(renderAll);
    renderAll();
    startClock();

    if (!S.getState().storageAvailable) {
      UI.toast(
        "No se pudo conectar con el servidor. Revisa que el contenedor esté corriendo.",
        "error",
        8000
      );
    }

    global.addEventListener("tempo:storage-error", () => {
      App.DataDialogs.renderSyncStatus();
      UI.toast(
        "No se pudo guardar en el servidor. Revisa la conexión y vuelve a intentar.",
        "error",
        7000
      );
    });
  }

  // Todo lo que depende de los datos se vuelve a pintar tras cada cambio.
  function renderAll() {
    R.all();
    App.Composer.render();
    App.RecurringDialog.render();
    App.LibraryDialog.render();
    App.Tags.refresh();
    App.DataDialogs.renderSyncStatus();
    App.Composer.refresh();
    App.Edit.refresh();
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
      App.Composer.rollDate(clockDate, today);
      clockDate = today;
      renderAll();
    }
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
      if (action === "reuse") App.Composer.reuse(button.dataset.id);
      if (action === "edit") App.Edit.open(button.dataset.id);
      if (action === "make-flex") App.Edit.open(button.dataset.id, true);
      if (action === "delete") App.Edit.confirmDelete(button.dataset.id);
      if (action === "reset-filters") S.resetFilters();
    });
  }

  /* ---------- Diálogos, teclado y sincronización ---------- */

  function bindDialogs() {
    document.querySelectorAll("[data-close-dialog]").forEach((button) => {
      button.addEventListener("click", () => {
        const owner = button.closest("dialog");
        if (owner) owner.close();
      });
    });
  }

  function bindKeyboard() {
    document.addEventListener("keydown", (event) => {
      const mod = event.metaKey || event.ctrlKey;

      if (mod && event.key.toLowerCase() === "k") {
        event.preventDefault();
        $("searchInput").focus();
        $("searchInput").select();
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
