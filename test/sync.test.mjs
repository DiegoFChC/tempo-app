// Guardado con el servidor caído y con otra pestaña cambiando los datos.
import test from "node:test";
import assert from "node:assert/strict";

import { Storage } from "../public/js/data/storage.js";
import { State as S } from "../public/js/data/state.js";

const server = { data: {}, version: 0, up: true, loseReply: false };
let errors = 0;
globalThis.dispatchEvent = () => (errors += 1);
globalThis.fetch = async (url, { method, headers, body } = {}) => {
  if (!server.up) throw new Error("sin conexión");
  const reply = (status, data) => ({
    ok: status === 200, status, json: async () => structuredClone(data),
    headers: new Headers({ ETag: `"${server.version}"` }),
  });
  if (method !== "PUT") return headers["If-None-Match"] === `"${server.version}"` ? reply(304) : reply(200, server.data);
  if (headers["If-Match"] !== `"${server.version}"`) return reply(409, {});
  server.data = JSON.parse(body);
  server.version += 1;
  if (server.loseReply) {
    server.loseReply = false;
    throw new Error("se cortó la respuesta");
  }
  return reply(200, { ok: true });
};

const entry = (start, end, generalTheme, patch) => ({
  date: "2026-12-14", start, end, flexible: false, generalTheme,
  specificTheme: "", description: "", tags: [], ...patch,
});
const add = (...args) => S.saveItems([entry(...args)]).own[0].id;
const idle = () => new Promise((resolve) => setTimeout(resolve, 10));
const shown = () => S.getState().db.entries.map((e) => `${e.start} ${e.generalTheme}`).sort();
const stored = () => Storage.normalizeDB(server.data).entries.map((e) => `${e.start} ${e.generalTheme}`).sort();
// Lo que haría otra pestaña: leer, cambiar y guardar.
const otherTab = (change) => {
  const db = Storage.normalizeDB(structuredClone(server.data));
  change(db);
  server.data = Storage.toFile(db);
  server.version += 1;
};
const push = (db, start, end, theme) =>
  db.entries.push(Storage.normalizeEntry({ ...entry(start, end, theme), id: `otra-${start}` }));

test.beforeEach(async () => {
  Object.assign(server, { data: {}, version: 0, up: true, loseReply: false });
  await S.init();
  errors = 0;
});

test("lo registrado con el servidor caído se guarda al volver", async () => {
  add("08:00", "09:00", "A");
  await idle();
  server.up = false;
  add("10:00", "11:00", "B");
  await idle();
  assert.equal(errors, 1);
  assert.equal(S.hasUnsaved(), true);

  server.up = true;
  await S.reload();
  assert.deepEqual(shown(), ["08:00 A", "10:00 B"]);
  assert.deepEqual(stored(), shown());
  assert.equal(S.hasUnsaved(), false);
});

test("si al abrir no había servidor, se combina con lo que tenía", async () => {
  add("08:00", "09:00", "A");
  S.setDailyGoal(6);
  await idle();
  server.up = false;
  await S.init();
  add("10:00", "11:00", "B");
  await idle();

  server.up = true;
  await S.reload();
  assert.deepEqual(stored(), ["08:00 A", "10:00 B"]);
  assert.equal(server.data.settings.goalHours, 6);
});

test("dos pestañas: se conservan los registros de las dos", async () => {
  add("08:00", "09:00", "A");
  await idle();
  otherTab((db) => push(db, "15:00", "16:00", "Otra"));
  add("10:00", "11:00", "B");
  await idle();
  assert.deepEqual(stored(), ["08:00 A", "10:00 B", "15:00 Otra"]);
  assert.deepEqual(shown(), stored());
});

test("dos pestañas: los borrados de cada una se respetan", async () => {
  const a = add("08:00", "09:00", "A");
  const b = add("10:00", "11:00", "B");
  add("12:00", "13:00", "C");
  await idle();
  otherTab((db) => {
    db.entries = db.entries.filter((e) => e.id !== b);
  });
  S.deleteItem(a);
  await idle();
  assert.deepEqual(stored(), ["12:00 C"]);
});

test("dos pestañas: borrar el último uso de un tema no lo quita del registro de la otra", async () => {
  const a = add("08:00", "09:00", "A");
  await idle();
  otherTab((db) => push(db, "15:00", "16:00", "A"));
  S.deleteItem(a);
  await idle();
  assert.deepEqual(stored(), ["15:00 A"]);
});

test("dos pestañas: el mismo registro cambiado en las dos, gana el más reciente", async () => {
  const a = add("08:00", "09:00", "A");
  await idle();
  otherTab((db) => {
    Object.assign(db.entries[0], { description: "otra", updatedAt: "2099-01-01T00:00:00.000Z" });
  });
  S.saveItems([entry("08:00", "09:00", "A", { description: "esta" })], a);
  await idle();
  assert.equal(S.getEntry(a).description, "otra");
});

test("si se pierde la respuesta, lo borrado después no reaparece", async () => {
  server.loseReply = true;
  const a = add("08:00", "09:00", "A");
  await idle();
  assert.equal(S.hasUnsaved(), true);
  await new Promise((resolve) => setTimeout(resolve, 2));
  S.deleteItem(a);
  await idle();
  assert.deepEqual(stored(), []);
  assert.deepEqual(shown(), []);
});

test("los cambios seguidos se guardan todos", async () => {
  add("08:00", "09:00", "A");
  add("10:00", "11:00", "B");
  add("12:00", "13:00", "C");
  await idle();
  assert.deepEqual(stored(), ["08:00 A", "10:00 B", "12:00 C"]);
  assert.equal(S.undo(), true);
  await idle();
  assert.deepEqual(stored(), ["08:00 A", "10:00 B"]);
});

test("al volver a la pestaña solo descarga si algo cambió", async () => {
  add("08:00", "09:00", "A");
  await idle();
  const db = S.getState().db;
  await S.reload();
  assert.equal(S.getState().db, db, "sin cambios sigue la misma base");

  otherTab((other) => push(other, "15:00", "16:00", "Otra"));
  await S.reload();
  assert.deepEqual(shown(), ["08:00 A", "15:00 Otra"]);
});
