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
const BACKUPS = path.join(dir, "backups");
test.beforeEach(() => {
  fs.rmSync(DATA, { force: true });
  fs.rmSync(BACKUPS, { recursive: true, force: true });
});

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

test("copia los datos antes del primer guardado del día y deja las últimas 7", async () => {
  fs.mkdirSync(BACKUPS);
  for (let day = 1; day <= 8; day += 1) fs.writeFileSync(path.join(BACKUPS, `tempo-2020-01-0${day}.json`), "{}");
  fs.writeFileSync(path.join(BACKUPS, "mio.json"), "{}");
  fs.writeFileSync(DATA, JSON.stringify(doc("antes")));

  let etag = (await fetch(`${url}/api/db`)).headers.get("etag");
  for (const id of ["uno", "dos"]) {
    const res = await put(etag, doc(id));
    assert.equal(res.status, 200);
    etag = res.headers.get("etag");
  }

  const files = fs.readdirSync(BACKUPS).filter((name) => name.startsWith("tempo-")).sort();
  assert.equal(files.length, 7);
  assert.equal(files[0], "tempo-2020-01-03.json");
  // La de hoy tiene lo que había antes de los dos guardados.
  assert.equal(JSON.parse(fs.readFileSync(path.join(BACKUPS, files[6]), "utf8")).records[0].id, "antes");
  assert.ok(fs.existsSync(path.join(BACKUPS, "mio.json")), "no toca otros archivos");
});

test("si la copia falla, igual guarda", async (t) => {
  t.mock.method(console, "error", () => {});
  fs.writeFileSync(BACKUPS, "no es una carpeta");
  const etag = (await fetch(`${url}/api/db`)).headers.get("etag");
  assert.equal((await put(etag, doc("a"))).status, 200);
});

test("solo responde a dominios permitidos y con cabeceras de seguridad", async () => {
  const get = (host) =>
    new Promise((resolve, reject) => {
      http.get({ host: "127.0.0.1", port: server.address().port, path: "/api/db", headers: { Host: host } }, (res) => {
        res.resume();
        resolve(res);
      }).on("error", reject);
    });

  for (const host of ["localhost:43871", "192.168.1.20:43871", "[::1]:43871", "mi-pc", "mi-mac.local:43871"]) {
    assert.equal((await get(host)).statusCode, 200, host);
  }
  for (const host of ["evil.example", "localhost.evil.example:43871", "127.0.0.1.evil.example"]) {
    const res = await get(host);
    assert.equal(res.statusCode, 403, host);
    assert.equal(res.headers["x-content-type-options"], "nosniff");
    assert.match(res.headers["content-security-policy"], /script-src 'self';/);
  }
});

test("comprime y no reenvía lo que el navegador ya tiene", async () => {
  const big = { ...doc("a"), records: Array.from({ length: 100 }, (_, i) => ({ id: `id-${i}`, description: "igual" })) };
  fs.writeFileSync(DATA, JSON.stringify(big));
  const raw = (headers) =>
    new Promise((resolve, reject) => {
      http.get(`${url}/api/db`, { headers }, async (res) => {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        resolve({ res, body: Buffer.concat(chunks) });
      }).on("error", reject);
    });

  const plain = await raw({});
  const packed = await raw({ "Accept-Encoding": "gzip" });
  assert.equal(plain.res.headers["content-encoding"], undefined);
  assert.equal(packed.res.headers["content-encoding"], "gzip");
  assert.ok(packed.body.length < plain.body.length / 3);
  assert.deepEqual(require("node:zlib").gunzipSync(packed.body), plain.body);

  const same = await raw({ "If-None-Match": plain.res.headers.etag });
  assert.equal(same.res.statusCode, 304);
  assert.equal(same.body.length, 0);

  const file = await fetch(`${url}/js/app.js`);
  const again = await fetch(`${url}/js/app.js`, { headers: { "If-None-Match": file.headers.get("etag") } });
  assert.equal(again.status, 304);
});

test("guarda las marcas de día tal cual", async () => {
  const etag = (await fetch(`${url}/api/db`)).headers.get("etag");
  const days = [{ id: "2026-12-25", date: "2026-12-25", kind: "off", reason: "Navidad", overtime: [], updatedAt: "x" }];
  assert.equal((await put(etag, { ...doc("a"), days })).status, 200);
  assert.deepEqual((await (await fetch(`${url}/api/db`)).json()).days, days);
});
