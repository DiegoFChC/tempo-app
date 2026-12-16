/* ==========================================================================
   Tempo — interfaz compartida: toasts y diálogo de confirmación
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const $ = (id) => document.getElementById(id);

  let resolver = null;
  let initialized = false;

  function init() {
    if (initialized) return;
    initialized = true;

    const dialog = $("confirmDialog");

    $("confirmCancel").addEventListener("click", () => closeConfirm(false));
    $("confirmOk").addEventListener("click", () => closeConfirm(true));

    dialog.addEventListener("cancel", (event) => {
      event.preventDefault();
      closeConfirm(false);
    });

    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) closeConfirm(false);
    });
  }

  function closeConfirm(value) {
    const dialog = $("confirmDialog");
    if (dialog.open) dialog.close();

    const resolve = resolver;
    resolver = null;
    if (resolve) resolve(value);
  }

  function confirm(options = {}) {
    init();

    if (resolver) closeConfirm(false);

    const dialog = $("confirmDialog");
    const okButton = $("confirmOk");

    $("confirmTitle").textContent = options.title || "Confirmar";
    $("confirmMessage").textContent = options.message || "";
    okButton.textContent = options.confirmLabel || "Confirmar";
    okButton.className = options.danger ? "btn btn--danger" : "btn btn--primary";

    dialog.showModal();

    return new Promise((resolve) => {
      resolver = resolve;
    });
  }

  function toast(message, type = "success", duration = 3400, action = null) {
    const host = $("toasts");
    if (!host) return;

    const element = document.createElement("div");
    element.className = `toast toast--${type}`;
    element.setAttribute("role", "status");

    const dot = document.createElement("span");
    dot.className = "toast__dot";
    dot.setAttribute("aria-hidden", "true");

    const text = document.createElement("span");
    text.textContent = message;

    element.append(dot, text);

    if (action) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "link";
      button.textContent = action.label;
      button.addEventListener("click", () => {
        element.remove();
        action.onClick();
      });
      element.append(button);
    }

    host.appendChild(element);

    global.setTimeout(() => {
      element.classList.add("is-leaving");
      global.setTimeout(() => element.remove(), 220);
    }, duration);
  }

  App.UI = { init, toast, confirm };
})(window);
