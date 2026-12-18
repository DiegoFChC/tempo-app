/* ==========================================================================
   Tempo — cronómetro en vivo (solo presentación)
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const S = App.State;

  const BASE_TITLE = "Tempo — Registro de tiempo";
  let interval = null;

  function init() {
    if (interval) return;
    tick();
    interval = global.setInterval(tick, 1000);
  }

  function tick() {
    const timer = S.getActiveTimer();
    const target = document.getElementById("runningElapsed");

    if (!timer) {
      if (document.title !== BASE_TITLE) document.title = BASE_TITLE;
      return;
    }

    const elapsed = U.formatTimer(S.elapsedSeconds(timer));
    if (target) target.textContent = elapsed;
    document.title = `${elapsed} · Tempo`;
  }

  App.Timer = { init, tick };
})(window);
