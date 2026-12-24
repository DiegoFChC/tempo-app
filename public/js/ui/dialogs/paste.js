/* ==========================================================================
   Tempo — pegar registros como texto, con vista previa
   ========================================================================== */

import { Paste } from "../../core/paste.js";
import { Prompt } from "../../core/prompt.js";
import { Utils as U } from "../../core/utils.js";
import { State as S } from "../../data/state.js";
import { Form } from "../form.js";
import { Render } from "../render.js";

const { savedToast, ensureVisible } = Form;
const { entryRange, entryLabel, conflictText, goalNote } = Render;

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

  return { parsed, result: parsed.items.length ? S.simulate(parsed.items) : null };
}

function refreshPaste() {
  const { parsed, result } = readPaste();
  const button = $("pasteSaveBtn");

  renderPreview($("pastePreview"), parsed, result);
  button.disabled = !result || parsed.problems.length > 0;
  button.textContent = !parsed.items.length
    ? "Guardar"
    : result && result.conflicts.length
      ? "Guardar con cruces"
      : `Guardar ${U.pluralize(parsed.items.length, "registro", "registros")}`;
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
    if (!parsed.items.length || parsed.problems.length) return;
    if (!S.saveItems(parsed.items)) return;

    dialog.close();
    $("pasteInput").value = "";
    savedToast(`${U.pluralize(parsed.items.length, "registro guardado", "registros guardados")}.`);
    ensureVisible(parsed.items.map((item) => item.date).sort()[0]);
  });
}

// Vista previa del texto pegado: cómo queda cada día completo.
function renderPreview(host, parsed, result) {
  const problems = parsed.problems
    .map((item) => `<li>Línea ${item.line}: ${U.escapeHTML(item.message)}</li>`)
    .join("");
  const conflicts = result
    ? result.conflicts.map((pair) => `<li>${U.escapeHTML(conflictText(pair))}</li>`).join("")
    : "";
  const dates = Array.from(new Set(parsed.items.map((item) => item.date))).sort();

  const days = result
    ? dates
        .map((date) => {
          const entries = result.entries
            .filter((entry) => entry.date === date)
            .sort((a, b) => a.start.localeCompare(b.start));
          const total = U.sumDurations(entries);
          const rows = entries
            .map((entry) => {
              const isNew = result.own.includes(entry);
              return `<li class="${isNew ? "is-new" : ""}"><span>${entryRange(entry)}</span><span>${U.escapeHTML([entry.generalTheme, entryLabel(entry)].join(" · "))}${isNew ? "" : " (ya registrada)"}</span></li>`;
            })
            .join("");
          return `<section><h3>${U.escapeHTML(U.formatLongDate(date))}<span>${U.formatDuration(total)} · ${goalNote(total)}</span></h3><ul class="paste-rows">${rows}</ul></section>`;
        })
        .join("")
    : "";

  host.innerHTML =
    (problems ? `<ul class="paste-problems">${problems}</ul>` : "") +
    (conflicts ? `<ul class="paste-problems paste-problems--warn">${conflicts}</ul>` : "") +
    days;
}

export const PasteDialog = { init };
