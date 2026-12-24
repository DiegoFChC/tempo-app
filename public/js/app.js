/* ==========================================================================
   Tempo — arranque: conecta los módulos, reloj, filtros y registro
   ========================================================================== */

import { Schedule as C } from "./core/schedule.js";
import { Utils as U } from "./core/utils.js";
import { State as S } from "./data/state.js";
import { Composer } from "./ui/composer.js";
import { DataDialogs } from "./ui/dialogs/data.js";
import { Edit } from "./ui/dialogs/edit.js";
import { LibraryDialog } from "./ui/dialogs/library.js";
import { PasteDialog } from "./ui/dialogs/paste.js";
import { RecurringDialog } from "./ui/dialogs/recurring.js";
import { Render as R } from "./ui/render.js";
import { Tags } from "./ui/tags.js";
import { Timer } from "./ui/timer.js";
import { UI } from "./ui/ui.js";

const $ = (id) => document.getElementById(id);

let clockDate = U.todayISO();

document.addEventListener("DOMContentLoaded", init);

async function init() {
  await S.init();
  UI.init();
  Timer.init();
  Tags.init();

  Composer.init();
  PasteDialog.init();
  RecurringDialog.init();
  LibraryDialog.init();
  bindFilters();
  bindLog();
  DataDialogs.init();
  Edit.init();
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

  globalThis.addEventListener("tempo:storage-error", () => {
    DataDialogs.renderSyncStatus();
    UI.toast(
      "No se pudo guardar en el servidor. Tus cambios se guardarán solos cuando vuelva; no cierres esta pestaña.",
      "error",
      7000
    );
  });
}

// Todo lo que depende de los datos se vuelve a pintar tras cada cambio.
function renderAll() {
  R.all();
  Composer.render();
  RecurringDialog.render();
  LibraryDialog.render();
  Tags.refresh();
  DataDialogs.renderSyncStatus();
  Composer.refresh();
  Edit.refresh();
}

/* ---------- Reloj y fecha ---------- */

function startClock() {
  updateClock();
  globalThis.setInterval(updateClock, 1000);
}

function updateClock() {
  const now = new Date();
  const [time, half] = C.formatTime(U.currentTime()).split(" ");
  $("liveClock").textContent = time;
  $("liveSeconds").textContent = `:${U.pad2(now.getSeconds())} ${half}`;

  const today = U.todayISO();
  if (today !== clockDate) {
    Composer.rollDate(clockDate, today);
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
  // Descripción larga: clic (o Enter/espacio) para verla completa y otra vez para cortarla.
  // Si se está seleccionando texto para copiarlo, no se abre ni se cierra.
  $("dayList").addEventListener("keydown", (event) => {
    const desc = event.target.closest(".entry__desc.can-toggle");
    if (!desc || (event.key !== "Enter" && event.key !== " ")) return;
    event.preventDefault();
    R.toggleDescription(desc);
  });

  // Si cambia el ancho (o carga la fuente), cambia qué descripciones no caben.
  let pending = false;
  const remeasure = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      R.markClamped();
    });
  };
  globalThis.addEventListener("resize", remeasure);
  document.fonts?.ready.then(remeasure);

  $("dayList").addEventListener("click", (event) => {
    const desc = event.target.closest(".entry__desc.can-toggle");
    if (desc) {
      if (!String(globalThis.getSelection())) R.toggleDescription(desc);
      return;
    }

    const button = event.target.closest("button[data-action]");
    if (!button) return;

    const action = button.dataset.action;

    if (action === "toggle-group") {
      S.toggleGroupExpansion(button.dataset.groupKey);
      return;
    }
    if (action === "reuse") Composer.reuse(button.dataset.id);
    if (action === "edit") Edit.open(button.dataset.id);
    if (action === "make-flex") Edit.open(button.dataset.id, true);
    if (action === "delete") Edit.confirmDelete(button.dataset.id);
    if (action === "reset-filters") S.resetFilters();
    if (action === "show-more") R.showMore();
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
  // Avisa antes de cerrar si hay cambios que el servidor aún no tiene.
  globalThis.addEventListener("beforeunload", (event) => {
    if (S.hasUnsaved()) event.preventDefault();
  });

  // Refresca al volver a la pestaña (por si se editó desde otro navegador/dispositivo).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") S.reload();
  });

  globalThis.addEventListener("focus", () => {
    S.reload();
  });
}
