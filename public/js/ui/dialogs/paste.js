/* ==========================================================================
   Tempo — pegar registros como texto, con vista previa
   ========================================================================== */

import { Paste } from "../../core/paste.js";
import { Prompt } from "../../core/prompt.js";
import { Utils as U } from "../../core/utils.js";
import { Days } from "../../data/days.js";
import { State as S } from "../../data/state.js";
import { Form } from "../form.js";
import { Render } from "../render.js";
import { UI } from "../ui.js";

const { savedToast, ensureVisible } = Form;
const { entryRange, entryLabel, conflictText, goalText, dayMarks } = Render;

const $ = (id) => document.getElementById(id);

const PASTE_EXAMPLE = [
  "almuerzo 1pm",
  "8:00-8:20am | Onix interno | Reuniones | Reunion daily | #Daily",
  "9:30-9:45am | PayComp | Reuniones | Reunion daily | #Daily",
  "8am-5pm* | PayComp | Desarrollo de tareas Jira | Ajustes del módulo | #Jira #Backend",
];

function readPaste() {
  const parsed = Paste.parse($("pasteInput").value, $("fDate").value || U.todayISO());
  const names = S.getThemeNames();
  const known = (list, name) =>
    list.find((item) => item.toLocaleLowerCase("es") === name.toLocaleLowerCase("es")) || name;

  // "paycomp" y "PayComp" deben ser el mismo tema.
  for (const item of parsed.items) {
    item.generalTheme = known(names.general, item.generalTheme);
    item.specificTheme = known(names.specific, item.specificTheme);
    item.tags = item.tags.map((tag) => known(names.tags, tag));
  }

  // Las marcas del día se suman a las que ya tiene; si chocan, es un problema más.
  const marks = parsed.days.length ? S.previewDayMarks(parsed.days) : null;
  if (marks && marks.problems.length) {
    parsed.problems = parsed.problems.concat(marks.problems).sort((a, b) => a.line - b.line);
  }

  return {
    parsed,
    result: parsed.items.length ? S.simulate(parsed.items) : null,
    days: marks ? marks.days : S.getDays(),
  };
}

function saveLabel(parsed, result) {
  const parts = [];
  if (parsed.items.length) parts.push(U.pluralize(parsed.items.length, "registro", "registros"));
  if (parsed.days.length) parts.push(U.pluralize(parsed.days.length, "marca", "marcas"));
  if (!parts.length) return "Guardar";
  return result && result.conflicts.length ? "Guardar con cruces" : `Guardar ${parts.join(" y ")}`;
}

function refreshPaste() {
  const { parsed, result, days } = readPaste();
  const button = $("pasteSaveBtn");

  renderPreview($("pastePreview"), parsed, result, days);
  button.disabled = (!parsed.items.length && !parsed.days.length) || parsed.problems.length > 0;
  button.textContent = saveLabel(parsed, result);
}

function promptText() {
  const names = (type) => S.sortedLibrary(type).map((item) => item.name);
  // Los tickets cambian cada semana: no sirven como nombres conocidos.
  const tags = S.tagOptions().map((tag) => tag.name).filter((name) => !U.isTicket(name));
  return Prompt.build({
    date: U.todayISO(),
    // Los temas pueden usarse sin estar en la biblioteca: van después.
    general: U.uniqueNames(names("general").concat(S.getThemeNames().general)),
    specific: U.uniqueNames(names("specific").concat(S.getThemeNames().specific)),
    tags,
    recurring: S.getRecurring(),
  });
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Sin permiso o abierto por http desde otro equipo: la forma antigua.
    // Va dentro del diálogo porque lo de afuera no puede recibir el foco.
    const area = document.createElement("textarea");
    area.value = text;
    $("pasteDialog").append(area);
    area.select();
    const copied = document.execCommand("copy");
    area.remove();
    return copied;
  }
}

let promptTimer = null;

async function copyPrompt() {
  const button = $("pastePromptBtn");
  const copied = await copyText(promptText());
  button.textContent = copied ? "¡Copiadas!" : "No se pudieron copiar";
  button.focus();
  clearTimeout(promptTimer);
  promptTimer = setTimeout(() => {
    button.textContent = "Copiar instrucciones para la IA";
  }, 2500);
}

function init() {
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
  $("pastePromptBtn").addEventListener("click", copyPrompt);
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
    if ((!parsed.items.length && !parsed.days.length) || parsed.problems.length) return;
    if (parsed.items.length && !S.saveItems(parsed.items)) return;
    S.saveDayMarks(parsed.days);

    dialog.close();
    $("pasteInput").value = "";
    const marks = parsed.days.length ? U.pluralize(parsed.days.length, "marca de día", "marcas de día") : "";
    if (parsed.items.length) {
      savedToast(`${U.pluralize(parsed.items.length, "registro guardado", "registros guardados")}${marks ? ` y ${marks}` : ""}.`);
    } else {
      UI.toast(`${U.capitalize(marks)} ${parsed.days.length === 1 ? "guardada" : "guardadas"}.`, "success");
    }
    ensureVisible(parsed.items.concat(parsed.days).map((item) => item.date).sort()[0]);
  });
}

// Vista previa del texto pegado: cómo queda cada día completo.
function renderPreview(host, parsed, result, dayList) {
  const problems = parsed.problems
    .map((item) => `<li>Línea ${item.line}: ${U.escapeHTML(item.message)}</li>`)
    .join("");
  const conflicts = result
    ? result.conflicts.map((pair) => `<li>${U.escapeHTML(conflictText(pair))}</li>`).join("")
    : "";
  const dates = Array.from(new Set(parsed.items.concat(parsed.days).map((item) => item.date))).sort();

  // Sin registros nuevos (solo marcas), el día se ve con lo que ya tiene.
  const allEntries = result ? result.entries : S.getState().db.entries;
  const preview = { days: dayList };
  const days = dates
    .map((date) => {
      const entries = allEntries
        .filter((entry) => entry.date === date)
        .sort((a, b) => a.start.localeCompare(b.start));
      const total = U.sumDurations(entries);
      const day = Days.find(preview, date);
      const goal = goalText(total, Days.expectedSeconds(preview, date, S.getState().goalHours), day);
      const rows = entries
        .map((entry) => {
          const isNew = Boolean(result) && result.own.includes(entry);
          return `<li class="${isNew ? "is-new" : ""}"><span>${entryRange(entry)}</span><span>${U.escapeHTML([entry.generalTheme, entryLabel(entry)].join(" · "))}${isNew ? "" : " (ya registrada)"}</span></li>`;
        })
        .join("");
      return `<section><h3>${U.escapeHTML(U.formatLongDate(date))}<span>${U.formatDuration(total)} · ${goal}</span></h3>${dayMarks(day)}${rows ? `<ul class="paste-rows">${rows}</ul>` : ""}</section>`;
    })
    .join("");

  host.innerHTML =
    (problems ? `<ul class="paste-problems">${problems}</ul>` : "") +
    (conflicts ? `<ul class="paste-problems paste-problems--warn">${conflicts}</ul>` : "") +
    days;
}

export const PasteDialog = { init };
