/* ==========================================================================
   Tempo — marcar un día: horas extra, jornada parcial o no laborable
   ========================================================================== */

import { Schedule as C } from "../../core/schedule.js";
import { Utils as U } from "../../core/utils.js";
import { State as S } from "../../data/state.js";
import { Form } from "../form.js";
import { UI } from "../ui.js";

const { clearInvalid, setTime, readTimes, clearFieldError } = Form;

const $ = (id) => document.getElementById(id);

const REMOVE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>';

function kind() {
  return document.querySelector('input[name="dayKind"]:checked').value;
}

function showKind() {
  const value = kind();
  $("dayRange").hidden = value !== "partial";
  $("dayReasonField").hidden = value === "normal";
  $("dayReasonLabel").textContent = value === "partial"
    ? "Por qué solo esa parte"
    : "Motivo (opcional), por ejemplo: Festivo, Navidad";
}

function overtimeRow(item = {}) {
  const li = document.createElement("li");
  li.className = "day-overtime__row";
  li.innerHTML = `
      <input class="input input--time" type="text" data-ot="start" placeholder="5:00 PM" aria-label="Inicio de la hora extra" autocomplete="off" spellcheck="false">
      <input class="input input--time" type="text" data-ot="end" placeholder="6:00 PM" aria-label="Fin de la hora extra" autocomplete="off" spellcheck="false">
      <input class="input" type="text" data-ot="reason" maxlength="500" placeholder="Motivo: revisar en stage con el equipo" aria-label="Motivo de la hora extra" autocomplete="off">
      <button type="button" class="icon-btn icon-btn--danger" data-remove-overtime aria-label="Quitar esta hora extra">${REMOVE_ICON}</button>`;
  li.querySelector('[data-ot="start"]').value = item.start ? C.formatTime(item.start) : "";
  li.querySelector('[data-ot="end"]').value = item.end ? C.formatTime(item.end) : "";
  li.querySelector('[data-ot="reason"]').value = item.reason || "";
  return li;
}

function fill(date) {
  const day = S.getDay(date);
  $("dDate").value = date;
  const value = day ? day.kind : "normal";
  document.querySelector(`input[name="dayKind"][value="${value}"]`).checked = true;
  setTime("dStart", day && day.start);
  setTime("dEnd", day && day.end);
  $("dReason").value = day ? day.reason : "";
  $("dayOvertime").replaceChildren(...(day ? day.overtime.map(overtimeRow) : []));
  $("dayClearBtn").hidden = !day;
  $("dayError").textContent = "";
  clearInvalid("dayForm");
  showKind();
}

function open(date = U.todayISO()) {
  fill(date);
  const dialog = $("dayDialog");
  if (!dialog.open) dialog.showModal();
}

function read() {
  const overtime = Array.from($("dayOvertime").children).map((row) => {
    const field = (name) => row.querySelector(`[data-ot="${name}"]`).value;
    const start = C.parseTime(field("start"));
    return { start, end: C.parseEndTime(field("end"), start), reason: field("reason").trim() };
  });
  return { kind: kind(), ...readTimes("d"), reason: $("dReason").value.trim(), overtime };
}

function fail(message, element) {
  $("dayError").textContent = message;
  if (element) {
    element.classList.add("is-invalid");
    element.focus();
  }
}

function save(event) {
  event.preventDefault();
  const date = $("dDate").value;
  if (!U.isValidISODate(date)) return fail("Elige la fecha.", $("dDate"));

  const data = read();
  const problem = S.validateDay(data);
  if (problem) {
    const rows = $("dayOvertime").children;
    const index = /^overtime-(\d+)$/.exec(problem.field);
    const target = problem.field === "range"
      ? (data.start ? $("dEnd") : $("dStart"))
      : problem.field === "reason"
        ? $("dReason")
        : index
          ? rows[Number(index[1])].querySelector(".input")
          : null;
    return fail(problem.message, target);
  }

  const before = S.getDay(date);
  S.setDay(date, data);
  const after = S.getDay(date);
  $("dayDialog").close();
  UI.toast(after ? "Día marcado." : before ? "Marcas del día quitadas." : "Sin cambios: no había nada que marcar.", after || before ? "success" : "info");
  Form.ensureVisible(date);
}

async function clearMarks() {
  const date = $("dDate").value;
  const ok = await UI.confirm({
    title: "Quitar marcas",
    message: `Se quitarán las horas extra y la jornada marcada del ${U.formatLongDate(date)}. Los registros de ese día no cambian.`,
    confirmLabel: "Quitar marcas",
    danger: true,
  });
  if (!ok) return;
  S.setDay(date, { kind: "normal", overtime: [] });
  $("dayDialog").close();
  UI.toast("Marcas del día quitadas.", "info");
}

function init() {
  const dialog = $("dayDialog");

  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      dialog.close();
      return;
    }
    const remove = event.target.closest("[data-remove-overtime]");
    if (remove) remove.closest("li").remove();
  });

  $("dDate").addEventListener("change", () => {
    if (U.isValidISODate($("dDate").value)) fill($("dDate").value);
  });
  for (const input of document.querySelectorAll('input[name="dayKind"]')) {
    input.addEventListener("change", showKind);
  }
  $("dayAddOvertime").addEventListener("click", () => {
    const row = overtimeRow();
    $("dayOvertime").append(row);
    row.querySelector(".input").focus();
  });
  // Al salir de un campo de hora, se ve como quedó entendida.
  $("dayForm").addEventListener("change", (event) => {
    const input = event.target;
    if (!input.classList.contains("input--time")) return;
    const value = C.parseTime(input.value);
    if (value) input.value = C.formatTime(value);
  });
  $("dayForm").addEventListener("input", (event) => clearFieldError(event, "dayError"));
  $("dayForm").addEventListener("submit", save);
  $("dayClearBtn").addEventListener("click", clearMarks);
}

export const DayDialog = { init, open };
