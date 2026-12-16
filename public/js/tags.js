/* ==========================================================================
   Tempo — selector de etiquetas: elegidas, búsqueda y lista por grupos
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const S = App.State;

  const MAX_TAGS = 12;
  const TICKETS_SHOWN = 6;
  const boxes = new Map();

  const keyOf = (name) => name.trim().toLocaleLowerCase("es");

  function mount(host) {
    const id = host.dataset.tagbox;
    host.innerHTML = `
      <div class="tagbox__control">
        <span class="tagbox__chosen"></span>
        <input type="text" id="${id}" maxlength="200" placeholder="Buscar o crear…" autocomplete="off" spellcheck="false">
      </div>
      <div class="tagbox__panel" hidden></div>`;

    const box = {
      host,
      tags: [],
      open: false,
      allTickets: false,
      chosen: host.querySelector(".tagbox__chosen"),
      input: host.querySelector("input"),
      panel: host.querySelector(".tagbox__panel"),
    };
    boxes.set(id, box);

    box.input.addEventListener("focus", () => setOpen(box, true));
    box.input.addEventListener("input", () => {
      // "Jira, Backend" se puede escribir o pegar de corrido.
      const parts = box.input.value.split(",");
      if (parts.length > 1) {
        box.input.value = parts.pop().trimStart();
        parts.forEach((name) => add(box, name));
      }
      setOpen(box, true);
    });
    box.input.addEventListener("keydown", (event) => onKey(box, event));

    // Evita que el campo pierda el foco (y cierre la lista) antes del clic.
    host.addEventListener("mousedown", (event) => {
      if (event.target !== box.input) event.preventDefault();
    });
    host.addEventListener("click", (event) => onClick(box, event));
    host.addEventListener("focusout", (event) => {
      if (host.contains(event.relatedTarget)) return;
      settle(box);
      setOpen(box, false);
    });
  }

  function onKey(box, event) {
    if (event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;

    if (event.key === "Enter") {
      event.preventDefault();
      const text = box.input.value.trim();
      if (!text) return;
      const [first] = matches(text);
      box.input.value = "";
      add(box, first ? first.name : text);
      render(box);
    } else if (event.key === "Backspace" && !box.input.value && box.tags.length) {
      box.tags.pop();
      render(box);
    } else if (event.key === "Escape" && box.open) {
      event.preventDefault();
      box.input.value = "";
      setOpen(box, false);
    }
  }

  function onClick(box, event) {
    const button = event.target.closest("button");

    if (button && button.dataset.tagAll) {
      box.allTickets = !box.allTickets;
    } else if (button) {
      const name = button.dataset.tag;
      const index = box.tags.findIndex((tag) => keyOf(tag) === keyOf(name));
      if (index >= 0) box.tags.splice(index, 1);
      else add(box, name);
      box.input.value = "";
    }

    box.input.focus();
    setOpen(box, true);
  }

  function setOpen(box, open) {
    box.open = open;
    if (!open) box.allTickets = false;
    render(box);
  }

  // Usa la escritura ya conocida: "jira" se agrega como "Jira".
  function add(box, rawName) {
    const [clean] = App.Storage.normalizeTags([rawName]);
    if (!clean || box.tags.length >= MAX_TAGS) return;
    if (box.tags.some((tag) => keyOf(tag) === keyOf(clean))) return;
    const known = S.getThemeNames().tags.find((tag) => keyOf(tag) === keyOf(clean));
    box.tags.push(known || clean);
  }

  // Texto sin confirmar: cuenta si es una etiqueta exacta o nueva; si era una búsqueda a medias, no.
  function settle(box) {
    const text = box.input.value.trim();
    if (!text) return;
    const found = matches(text);
    if (!found.length || keyOf(found[0].name) === keyOf(text)) add(box, text);
    box.input.value = "";
  }

  // Busca en todas las etiquetas, también las usadas que no están en la biblioteca.
  function matches(text) {
    const query = keyOf(text);
    const rank = (name) => (name === query ? 0 : name.startsWith(query) ? 1 : 2);
    return S.tagOptions(true)
      .filter((item) => keyOf(item.name).includes(query))
      .sort((a, b) => rank(keyOf(a.name)) - rank(keyOf(b.name)) || b.count - a.count);
  }

  function optionHTML(box, item) {
    const active = box.tags.some((tag) => keyOf(tag) === keyOf(item.name));
    const name = U.escapeHTML(item.name);
    return `
      <button type="button" class="quick-chip tagbox__option${active ? " is-active" : ""}" data-tag="${name}" aria-pressed="${active}">
        <i class="quick-chip__dot" style="--hue:${U.hueFromString(item.name)}"></i>
        <span class="quick-chip__name">${name}</span>
        ${item.count ? `<span class="quick-chip__count">${item.count}</span>` : ""}
      </button>`;
  }

  function groupHTML(title, content) {
    return `<div class="tagbox__group"><span class="tagbox__title">${title}</span><div class="tagbox__options">${content}</div></div>`;
  }

  function panelHTML(box) {
    const text = box.input.value.trim();
    const option = (item) => optionHTML(box, item);

    if (text) {
      const found = matches(text);
      const exact = found.some((item) => keyOf(item.name) === keyOf(text));
      const create = exact
        ? ""
        : `<button type="button" class="quick-chip quick-chip--more tagbox__option" data-tag="${U.escapeHTML(text)}">+ Crear “${U.escapeHTML(text)}”</button>`;
      return groupHTML("Resultados", found.map(option).join("") + create);
    }

    const items = S.tagOptions();
    const general = items.filter((item) => !U.isTicket(item.name));
    const tickets = items
      .filter((item) => U.isTicket(item.name))
      .sort((a, b) => b.last.localeCompare(a.last) || b.name.localeCompare(a.name, "es", { numeric: true }));
    const shown = box.allTickets ? tickets : tickets.slice(0, TICKETS_SHOWN);
    const toggle =
      tickets.length > TICKETS_SHOWN
        ? `<button type="button" class="quick-chip quick-chip--more tagbox__option" data-tag-all="1">${box.allTickets ? "Ver menos" : `Ver los ${tickets.length}`}</button>`
        : "";

    return (
      (general.length ? groupHTML("Generales", general.map(option).join("")) : "") +
        (tickets.length ? groupHTML("Tickets recientes", shown.map(option).join("") + toggle) : "") ||
      '<p class="library-empty">Escribe una etiqueta y pulsa Enter para crearla.</p>'
    );
  }

  function render(box) {
    box.chosen.innerHTML = box.tags
      .map((tag) => {
        const name = U.escapeHTML(tag);
        return `<button type="button" class="tagbox__tag" data-tag="${name}" aria-label="Quitar ${name}" title="Quitar">${name}<span aria-hidden="true">×</span></button>`;
      })
      .join("");
    box.input.placeholder = box.tags.length ? "Añadir…" : "Buscar o crear…";
    box.panel.hidden = !box.open;
    box.panel.innerHTML = box.open ? panelHTML(box) : "";
  }

  function init() {
    document.querySelectorAll("[data-tagbox]").forEach(mount);
    refresh();
  }

  function refresh() {
    boxes.forEach(render);
  }

  function get(id) {
    const box = boxes.get(id);
    settle(box);
    render(box);
    return box.tags.slice();
  }

  // Sin confirmar el texto pendiente: para vistas previas mientras se escribe.
  function peek(id) {
    return boxes.get(id).tags.slice();
  }

  function set(id, tags) {
    const box = boxes.get(id);
    box.tags = App.Storage.normalizeTags(tags || []);
    box.input.value = "";
    render(box);
  }

  function rename(from, to) {
    for (const [id, box] of boxes) {
      set(id, box.tags.map((tag) => (keyOf(tag) === keyOf(from) ? to : tag)));
    }
  }

  App.Tags = { init, refresh, get, peek, set, rename };
})(window);
