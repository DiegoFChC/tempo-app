/* ==========================================================================
   Tempo — editar y eliminar una entrada o un bloque completo
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const S = App.State;
  const C = App.Schedule;
  const UI = App.UI;
  const { clearInvalid, setTime, setFlex, refreshPlan, bindTimeFields, clearFieldError, saveForm, savedToast, ensureVisible } = App.Form;

  const $ = (id) => document.getElementById(id);

  const EDIT_FIELDS = {
    date: "eDate",
    start: "eStart",
    end: "eEnd",
    lunch: "eLunchTime",
    general: "eGeneral",
  };

  let editingId = null;
  let editOriginal = null;

  function init() {
    App.Form.register("e", {
      badge: "eDuration",
      replaceId: () => editingId,
      original: () => editOriginal,
    });
    bindEditDialog();

    $("editForm").addEventListener("keydown", (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        $("editForm").requestSubmit();
      }
    });
  }

  // Con el diálogo abierto, la vista previa sigue los cambios de los datos.
  function refresh() {
    if (editingId) refreshPlan("e");
  }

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
    clearInvalid("editForm");

    refreshPlan("e");

    const dialog = $("editDialog");
    if (!dialog.open) dialog.showModal();
  }

  function bindEditDialog() {
    const dialog = $("editDialog");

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
      if (id) confirmDelete(id);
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

  async function confirmDelete(id) {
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

  App.Edit = { init, refresh, open: openEdit, confirmDelete };
})(window);
