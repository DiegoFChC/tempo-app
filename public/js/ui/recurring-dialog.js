/* ==========================================================================
   Tempo — tareas repetidas: crear, editar y eliminar
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const S = App.State;
  const C = App.Schedule;
  const UI = App.UI;
  const { clearInvalid, setTime, readTimes, validateEntry, showError, clearFieldError } = App.Form;

  const $ = (id) => document.getElementById(id);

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
    clearInvalid("recurringForm");
  }

  function openRecurring() {
    editRecurring(null);
    const dialog = $("recurringDialog");
    if (!dialog.open) dialog.showModal();
  }

  function init() {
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

  function render() {
    const templates = S.getRecurring();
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

  App.RecurringDialog = { init, render, open: openRecurring };
})(window);
