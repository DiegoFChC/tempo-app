"use strict";

// La página se arma en el servidor con las partes de public/views.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { renderHTML } = require("../server.js");

const PUBLIC = path.join(__dirname, "..", "public");

test("arma la página con todas sus partes", async () => {
  const html = await renderHTML(path.join(PUBLIC, "index.html"));

  assert.ok(!html.includes("<!-- include"), "quedó un include sin reemplazar");
  for (const id of ["editDialog", "pasteDialog", "libraryDialog", "exportDialog", "importDialog",
    "mergeDialog", "recurringDialog", "themeDialog", "confirmDialog", "runningBar", "toasts"]) {
    assert.ok(html.includes(`id="${id}"`), `falta ${id}`);
  }

  // Cada hoja de estilo y script que pide la página existe.
  const files = [...html.matchAll(/(?:src|href)="((?:js|css)\/[^?"]+)/g)].map((m) => m[1]);
  assert.ok(files.length > 30);
  for (const file of files) assert.ok(fs.existsSync(path.join(PUBLIC, file)), `no existe ${file}`);

  // Ningún id repetido entre partes.
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), []);
});

test("avisa si falta una parte", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tempo-"));
  try {
    const file = path.join(dir, "page.html");
    fs.writeFileSync(file, "<body>\n  <!-- include views/no-existe.html -->\n</body>\n");
    await assert.rejects(renderHTML(file), /Falta la parte views\/no-existe.html/);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
