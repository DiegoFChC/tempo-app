/* ==========================================================================
   Tempo — cronómetro en vivo (solo presentación)
   ========================================================================== */

import { Utils as U } from "../core/utils.js";
import { State as S } from "../data/state.js";

const BASE_TITLE = "Tempo — Registro de tiempo";
let interval = null;

function init() {
  if (interval) return;
  tick();
  interval = globalThis.setInterval(tick, 1000);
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

export const Timer = { init, tick };
