/* ==========================================================================
   Tempo — campos de registro compartidos: horas, almuerzo, vista previa y guardado
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const S = App.State;
  const C = App.Schedule;
  const UI = App.UI;
  const { entryRange, entryLabel, conflictText } = App.Render;

  const $ = (id) => document.getElementById(id);

  // Cada formulario de registro: "f" (principal) y "e" (edición, que se registra al iniciar).
  const contexts = { f: { badge: "durationPreview", replaceId: () => null, original: () => null } };

  function register(prefix, context) {
    contexts[prefix] = context;
  }

  function clearInvalid(formId) {
    $(formId)
      .querySelectorAll(".is-invalid")
      .forEach((element) => element.classList.remove("is-invalid"));
  }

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
    const original = contexts[prefix].original();
    const untouched =
      original &&
      !original.flexible &&
      ["date", "start", "end"].every((key) => item[key] === original[key]);

    return {
      ...item,
      durationSec: untouched
        ? original.durationSec
        : (U.timeToMinutes(item.end) - U.timeToMinutes(item.start)) * 60,
    };
  }

  function refreshPlan(prefix) {
    const item = withDuration(prefix, readForm(prefix));
    const badge = $(contexts[prefix].badge);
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
    const result = ready ? S.simulate([item], contexts[prefix].replaceId()) : null;

    if (!result) {
      badge.textContent = "—";
      host.hidden = true;
      return;
    }

    badge.textContent = U.formatDuration(U.sumDurations(result.own));
    badge.classList.add(result.own.length ? "is-valid" : "is-invalid");
    renderPlan(host, item, result);
  }

  // Vista previa bajo las horas del formulario.
  function renderPlan(host, item, result) {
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

    const replaceId = contexts[prefix].replaceId();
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
        message: `${conflictText(preview.conflicts[0])}. Ese tiempo se contaría doble.`,
        confirmLabel: "Guardar igual",
      });
      if (!ok) return null;
    }

    const result = S.saveItems([item], replaceId);
    return result && { ...result, item };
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

  function ensureVisible(date) {
    const from = S.rangeStart(S.getState().filters.range);
    if (from && date < from) {
      S.setFilter({ range: "all" });
    }
  }

  App.Form = {
    register,
    clearInvalid,
    setTime,
    readTimes,
    setFlex,
    readForm,
    refreshPlan,
    bindTimeFields,
    validateEntry,
    showError,
    clearFieldError,
    saveForm,
    savedToast,
    ensureVisible,
  };
})(window);
