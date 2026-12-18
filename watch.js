"use strict";

// Arranca server.js y lo reinicia cuando cambia (lo usa docker-compose).
//
// No usa `node --watch`: ese espera avisos del sistema de archivos, y en Mac
// esos avisos no llegan al contenedor cuando git reemplaza el archivo (al
// cambiar de rama o hacer merge). Aquí se revisa la fecha del archivo cada
// segundo, que siempre funciona.

const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const FILE = path.join(__dirname, "server.js");

let child = null;
let restarting = false;
let stopping = false;

function start() {
  child = spawn(process.execPath, [FILE], { stdio: "inherit" });
  child.on("exit", (code, signal) => {
    child = null;
    if (restarting) {
      restarting = false;
      start();
    } else if (!stopping) {
      // Si se cayó (por ejemplo, un error al editar), vuelve a arrancar cuando cambie.
      console.log(`server.js se detuvo (${code ?? signal}). Se reinicia cuando cambie el archivo.`);
    }
  });
}

fs.watchFile(FILE, { interval: 1000 }, (now, before) => {
  if (now.mtimeMs === before.mtimeMs && now.size === before.size && now.ino === before.ino) return;
  console.log("Cambió server.js: reiniciando.");
  if (child) {
    restarting = true;
    child.kill("SIGTERM");
  } else {
    start();
  }
});

// docker stop: detener el servidor y salir.
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    stopping = true;
    fs.unwatchFile(FILE);
    if (child) child.once("exit", () => process.exit(0)).kill(signal);
    else process.exit(0);
  });
}

start();
