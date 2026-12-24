"use strict";

// El servidor de verdad, con un archivo de datos temporal.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tempo-"));
const DATA = path.join(dir, "tempo.json");
process.env.DATA_PATH = DATA;
const { renderHTML, server } = require("../server.js");

let url;
test.before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => {
  server.close();
  server.closeAllConnections();
  fs.rmSync(dir, { recursive: true });
});
test.beforeEach(() => fs.rmSync(DATA, { force: true }));

// fetch corrige las direcciones: para mandarlas tal cual hace falta http.
const status = (target) =>
  new Promise((resolve, reject) => {
    const { port } = server.address();
    http.get({ host: "127.0.0.1", port, path: target }, (res) => {
      res.resume();
      resolve(res.statusCode);
    }).on("error", reject);
  });

const put = (etag, body) =>
  fetch(`${url}/api/db`, { method: "PUT", headers: etag ? { "If-Match": etag } : {}, body: JSON.stringify(body) });
const doc = (id) => ({ version: 3, records: [{ id }], updatedAt: "2026-12-14T00:00:00.000Z", createdAt: "x" });

test("una dirección mal formada no tumba el servidor", async () => {
  assert.equal(await status("/%"), 400);
  assert.notEqual(await status("//"), 500);
  assert.equal(await status("/api/health"), 200);
});

test("arma la página con finales de línea de Windows", async () => {
  const file = path.join(dir, "page.html");
  fs.writeFileSync(file, "<body>\r\n  <!-- include views/scripts.html -->\r\n</body>\r\n");
  const html = await renderHTML(file);
  assert.ok(!html.includes("<!-- include"));
  assert.ok(html.includes("js/app.js"));
});

test("un error de lectura no toca los datos", async (t) => {
  fs.writeFileSync(DATA, JSON.stringify(doc("a")));
  const before = fs.readFileSync(DATA, "utf8");
  t.mock.method(console, "error", () => {});
  const read = t.mock.method(fsp, "readFile", async () => {
    throw Object.assign(new Error("ocupado"), { code: "EBUSY" });
  });

  assert.equal((await fetch(`${url}/api/db`)).status, 503);
  assert.equal((await put('"x"', doc("b"))).status, 503);
  read.mock.restore();
  assert.equal(fs.readFileSync(DATA, "utf8"), before);

  // Dañado: también se avisa y queda como está.
  fs.writeFileSync(DATA, '{"version":3,');
  assert.equal((await fetch(`${url}/api/db`)).status, 500);
  assert.equal((await put('"x"', doc("b"))).status, 500);
  assert.equal(fs.readFileSync(DATA, "utf8"), '{"version":3,');
});

test("solo guarda si los datos no cambiaron desde que se leyeron", async () => {
  const etag = (await fetch(`${url}/api/db`)).headers.get("etag");
  assert.equal((await put("", doc("a"))).status, 428);

  // Dos a la vez desde la misma versión: solo entra una.
  const both = await Promise.all([put(etag, doc("a")), put(etag, doc("b"))]);
  assert.deepEqual(both.map((res) => res.status).sort(), [200, 409]);

  const saved = JSON.parse(fs.readFileSync(DATA, "utf8"));
  assert.equal((await put(etag, saved)).status, 200, "repetir lo ya guardado está bien");
  const next = both.find((res) => res.ok).headers.get("etag");
  assert.equal((await put(next, doc("c"))).status, 200);
});
