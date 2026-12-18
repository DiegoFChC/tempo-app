/* ==========================================================================
   Tempo — biblioteca de temas y etiquetas: añadir, renombrar y quitar
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const S = App.State;
  const UI = App.UI;
  const { clearFieldError } = App.Form;
  const { ICONS } = App.Render;

  const $ = (id) => document.getElementById(id);

  let themeEditing = null;

  function init() {
    $("libraryBtn").addEventListener("click", openLibrary);
    bindThemeEditor();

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
  }

  function openLibrary() {
    const dialog = $("libraryDialog");

    render();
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
      const names = U.splitList(input.value);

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

  function render() {
    const usage = S.getThemeUsage();
    const library = S.getLibrary();

    for (const type of App.Library.TYPES) {
      const list = $(`${type}LibraryList`);
      const counter = $(`${type}LibraryCount`);
      const usedButton = document.querySelector(`[data-add-used="${type}"]`);
      const items = S.sortedLibrary(type, usage);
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

  App.LibraryDialog = { init, render, open: openLibrary };
})(window);
