import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { Schedule as C } from "../public/js/core/schedule.js";
import { Paste } from "../public/js/core/paste.js";
import { Utils as U } from "../public/js/core/utils.js";
import { Storage } from "../public/js/data/storage.js";
import { Library as L } from "../public/js/data/library.js";
import { Registry } from "../public/js/data/registry.js";
import { Importer as Imp } from "../public/js/data/importer.js";
import { State as S } from "../public/js/data/state.js";

// Sin servidor: guardar responde bien y leer devuelve una base vacía.
globalThis.fetch = async (url, options) =>
  options && options.method === "PUT"
    ? { ok: true, json: async () => ({ ok: true }) }
    : { ok: true, json: async () => ({}) };
const __dirname = import.meta.dirname;
const DAY = "2026-12-14";
const work = (patch) => ({
  date: DAY, start: "08:00", end: "17:00", flexible: true, lunch: "auto",
  generalTheme: "PayComp", specificTheme: "", description: "Trabajo", tags: [], ...patch,
});
const meeting = (start, end, patch) => ({
  date: DAY, start, end, flexible: false, generalTheme: "PayComp",
  specificTheme: "Reuniones", description: "", tags: [], ...patch,
});
const parts = (entries) =>
  entries.filter((e) => e.blockId).map((e) => `${e.start}-${U.endTime(e.start, e.durationSec)}`);
const current = () => parts(S.getState().db.entries);
// La base en memoria, como queda en el archivo JSON.
const asFile = (db) => JSON.stringify(Storage.toFile(db));

test.beforeEach(async () => {
  await S.init();
});

test("interpreta horas con y sin AM/PM", () => {
  const cases = {
    8: "08:00", 830: "08:30", "8:30": "08:30", "5pm": "17:00", "5:30 p. m.": "17:30",
    "15:00": "15:00", 1500: "15:00", 5: "17:00", 12: "12:00", "12am": "00:00", "12pm": "12:00",
    "6am": "06:00", "8:00 AM": "08:00", "0:15": "00:15", 25: "", "8:75": "", hola: "", "": "",
  };
  for (const [text, expected] of Object.entries(cases)) assert.equal(C.parseTime(text), expected, text);
  assert.equal(C.formatTime("00:05"), "12:05 AM");
  assert.equal(C.formatTime("12:00"), "12:00 PM");
  assert.equal(C.parseEndTime("8", "18:00"), "20:00");
});

test("interpreta rangos", () => {
  const cases = [
    ["8", "5pm", "08:00", "17:00"], ["8", "5", "08:00", "17:00"], ["10", "10:35am", "10:00", "10:35"],
    ["8", "9pm", "20:00", "21:00"], ["9", "12pm", "09:00", "12:00"], ["6:30", "7:30", "18:30", "19:30"],
    ["6", "2pm", "06:00", "14:00"], ["12", "1", "12:00", "13:00"], ["12:30", "1:30pm", "12:30", "13:30"],
    ["8", "17:00", "08:00", "17:00"], ["6", "9am", "06:00", "09:00"],
  ];
  for (const [a, b, start, end] of cases) assert.deepEqual(C.parseRange(a, b), { start, end }, `${a}-${b}`);
  assert.equal(C.parseRange("5pm", "8am"), null);
});

test("el ejemplo original: 8 a 3 con reunión de 9 a 10 y almuerzo a las 12", () => {
  S.saveItems([work({ end: "15:00", lunch: "12:00" }), meeting("09:00", "10:00")]);
  assert.deepEqual(current(), ["08:00-09:00", "10:00-12:00", "13:00-15:00"]);
});

test("el bloque se reacomoda al agregar, mover y borrar reuniones", () => {
  S.saveItems([work()]);
  assert.deepEqual(current(), ["08:00-13:00", "14:00-17:00"]);

  const [id] = S.saveItems([meeting("09:00", "10:00")]).ids;
  assert.deepEqual(current(), ["08:00-09:00", "10:00-13:00", "14:00-17:00"]);

  S.saveItems([meeting("15:00", "15:30")], id);
  assert.deepEqual(current(), ["08:00-13:00", "14:00-15:00", "15:30-17:00"]);

  S.deleteItem(id);
  assert.deepEqual(current(), ["08:00-13:00", "14:00-17:00"]);

  assert.equal(S.undo(), true);
  assert.deepEqual(current(), ["08:00-13:00", "14:00-15:00", "15:30-17:00"]);
  assert.equal(S.undo(), false);
});

test("el almuerzo automático pasa a las 12 si hay reunión a la 1, y vuelve", () => {
  S.saveItems([work()]);
  const [id] = S.saveItems([meeting("13:00", "13:50")]).ids;
  assert.deepEqual(current(), ["08:00-12:00", "13:50-17:00"]);
  S.saveItems([meeting("10:00", "10:30")], id);
  assert.deepEqual(current(), ["08:00-10:00", "10:30-13:00", "14:00-17:00"]);
});

test("editar una parte edita el bloque completo, y convertir no deja restos", () => {
  S.saveItems([work(), meeting("09:00", "10:00")]);
  const last = S.getState().db.entries.filter((e) => e.blockId).pop();
  assert.equal(S.getItem(last.id).end, "17:00");

  S.saveItems([work({ end: "16:00" })], last.id);
  assert.deepEqual(current(), ["08:00-09:00", "10:00-13:00", "14:00-16:00"]);

  const id = S.getState().db.blocks[0].id;
  S.saveItems([work({ flexible: false })], id);
  assert.equal(S.getState().db.blocks.length, 0);
  assert.equal(S.getState().db.entries.length, 2);

  S.saveItems([work()], id);
  assert.equal(S.getState().db.entries.length, 4);
  S.deleteItem(id);
  assert.equal(S.getState().db.entries.length, 1);
});

test("un bloque totalmente tapado se conserva y reaparece", () => {
  S.saveItems([work({ start: "09:00", end: "10:00" })]);
  const [id] = S.saveItems([meeting("08:30", "10:30")]).ids;
  assert.deepEqual(current(), []);
  assert.equal(S.getState().db.blocks.length, 1);
  S.deleteItem(id);
  assert.deepEqual(current(), ["09:00-10:00"]);
});

test("avisa de cruces entre fijas y entre bloques, no entre bloque y fija", () => {
  S.saveItems([work(), meeting("09:00", "10:00")]);
  assert.equal(C.conflicts(S.getState().db.entries).length, 0);
  assert.equal(S.simulate([meeting("09:30", "10:30")]).conflicts.length, 1);
  assert.ok(S.simulate([work({ start: "14:00" })]).conflicts.length > 0);
  assert.equal(S.simulate([meeting("10:00", "11:00")]).adjusted.length, 1);
});

test("exportar e importar conserva bloques; una copia vieja no revierte la conversión", () => {
  const [id] = S.saveItems([work({ flexible: false })]).ids;
  const old = asFile(S.getState().db).replaceAll(/"updatedAt":"20\d\d/g, '"updatedAt":"2001');
  S.saveItems([work()], id);

  S.importDB(Storage.parseImport(old));
  assert.deepEqual(current(), ["08:00-13:00", "14:00-17:00"]);
  assert.equal(S.getState().db.entries.length, 2);

  const copy = Storage.parseImport(asFile(S.getState().db));
  assert.deepEqual(parts(copy.entries).sort(), current().sort());
  S.importDB(copy);
  assert.equal(S.getState().db.entries.length, 2);
});

test("ofrece repetir la última daily y la última reunión con cliente", () => {
  S.saveItems([
    meeting("13:00", "14:00", { date: "2026-11-30", description: "Reunión con cliente PayComp" }),
    meeting("08:00", "08:20", { date: "2026-12-11", description: "Reunion daily 11-12" }),
    meeting("09:30", "09:40", { description: "Reunion daily 14-12", tags: ["Daily"] }),
    meeting("15:00", "16:00", { description: "Corregir pantalla de cliente" }),
  ]);
  assert.deepEqual(
    S.quickMeetings().map(({ label, entry }) => [label, entry.date, entry.start]),
    [["Daily", DAY, "09:30"], ["Cliente", "2026-11-30", "13:00"]]
  );
});

test("renombrar un tema también cambia el bloque", () => {
  S.saveItems([work()]);
  S.addTheme("general", "PayComp");
  S.renameTheme("general", "PayComp", "Nuevo");
  assert.ok(S.getState().db.entries.every((e) => e.generalTheme === "Nuevo"));
});

test("lee el texto pegado sin importar el orden", () => {
  const { items, problems } = Paste.parse(
    `14/12/2026
8am-5pm* | PayComp | Desarrollo | Ajustes | parte 2 | #Jira #Atlas re-design
almuerzo 12pm

- 8:00-8:20am | Onix interno | Reuniones | Daily | #Daily
2026-12-15
9 a 10 | PayComp`,
    "2026-01-01"
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(items.map((i) => [i.date, i.start, i.end, i.flexible]), [
    [DAY, "08:00", "17:00", true], [DAY, "08:00", "08:20", false], ["2026-12-15", "09:00", "10:00", false],
  ]);
  assert.equal(items[0].lunch, "12:00");
  assert.equal(items[0].description, "Ajustes | parte 2");
  assert.deepEqual(items[0].tags, ["Jira", "Atlas re-design"]);
});

test("señala la línea con error", () => {
  const { problems } = Paste.parse("31/02/2026\n5pm-8am | X\n8-9 |\nhola\nalmuerzo 1pm\n* 8-9 | X", DAY);
  assert.deepEqual(problems.map((p) => p.line), [1, 2, 3, 4, 5, 6]);
});

test("exporta e importa solo el periodo elegido, con sus etiquetas", () => {
  S.saveItems([
    work({ tags: ["Nueva"] }),
    meeting("09:00", "10:00", { tags: ["Daily"] }),
    meeting("09:00", "10:00", { date: "2026-12-15", tags: ["Otra"] }),
  ]);
  const { db } = S.getState();
  const day = Storage.sliceDB(db, { from: DAY, to: DAY });
  assert.ok(day.entries.length && day.entries.every((e) => e.date === DAY));
  assert.equal(day.blocks.length, 1);
  assert.equal(Storage.sliceDB(db, { from: "2026-12-15", to: "2026-12-15" }).blocks.length, 0);
  assert.equal(Storage.sliceDB(db).entries.length, db.entries.length);

  // Volver a importar el día corregido no toca los demás.
  const copy = JSON.parse(JSON.stringify(day));
  copy.blocks[0].description = "Corregido";
  copy.blocks[0].updatedAt = "2099-01-01T00:00:00.000Z";
  const total = db.entries.length;
  const result = S.importDB(Storage.parseImport(asFile(copy)));
  assert.deepEqual([result.added, result.updated], [0, 1]);
  assert.equal(S.getState().db.entries.length, total);
  assert.ok(S.getState().db.entries.some((e) => e.description === "Corregido"));
});

test("guarda las etiquetas nuevas en la biblioteca", () => {
  S.saveItems([work({ tags: ["Nueva", "nueva", "Jira"] })]);
  assert.deepEqual(S.getLibrary().tags, ["Nueva", "Jira"]);

  const file = { entries: [{ ...meeting("09:00", "10:00"), tags: ["WOPR"] }] };
  S.importDB(Storage.parseImport(JSON.stringify(file)));
  assert.ok(S.libraryHas("tags", "WOPR"));

  // Una etiqueta usada que no está guardada también sale en el JSON.
  S.removeTheme("tags", "WOPR");
  const tags = Storage.toFile(Storage.sliceDB(S.getState().db)).tags;
  assert.ok(tags.some((tag) => tag.name === "WOPR" && !tag.saved));
});

test("crea, modifica y elimina tareas repetidas", () => {
  S.saveItems([meeting("09:30", "09:40", { description: "Reunion daily 14-12", tags: ["Daily"] })]);
  assert.deepEqual(S.getRecurring().map((t) => [t.name, t.start, t.end]), [["Daily PayComp", "09:30", "09:40"]]);

  const item = S.saveRecurring({ name: "Andrés", start: "15:00", end: "15:30", generalTheme: "PayComp", tags: ["Nueva"] });
  assert.equal(S.getRecurring().length, 2);
  assert.ok(S.libraryHas("tags", "Nueva"));
  S.saveRecurring({ ...item, end: "16:00" }, item.id);
  assert.equal(S.getRecurring().find((t) => t.id === item.id).end, "16:00");
  assert.equal(S.saveRecurring({ ...item, end: "14:00" }, item.id), null);

  const copy = Storage.parseImport(asFile(S.getState().db));
  assert.equal(copy.recurring.length, 2);
  for (const { id } of S.getRecurring()) S.removeRecurring(id);
  // Eliminadas todas, la daily del registro no vuelve a proponerse sola.
  assert.deepEqual(S.getRecurring(), []);
});

test("al importar compara y respeta lo elegido", () => {
  S.saveItems([
    meeting("09:00", "10:00", { description: "Igual", tags: ["A", "B"] }),
    meeting("11:00", "12:00", { description: "Viejo", tags: ["A"] }),
    meeting("14:00", "15:00", { description: "Otro", tags: ["A"] }),
  ]);
  const load = () => Storage.parseImport(asFile(file));
  const file = JSON.parse(JSON.stringify(S.getState().db));
  const at = (start, list = file.entries) => list.find((e) => e.start === start);
  Object.assign(at("09:00"), { tags: ["B", "A"], updatedAt: "2099-01-01T00:00:00.000Z" });
  Object.assign(at("11:00"), { description: "Nuevo", tags: ["B"] });
  Object.assign(at("14:00"), { id: "otro-id", description: "Recreado" });

  const { added, same, conflicts } = S.compareImport(load());
  assert.deepEqual([added.length, same, conflicts.length], [0, 1, 2]);
  assert.deepEqual(conflicts[0].fields.map((f) => f.key), ["Descripción"]);
  assert.ok(conflicts[0].tagsDiffer && !conflicts[1].tagsDiffer);

  S.importDB(load(), new Map([
    [conflicts[0].id, { use: "current", joinTags: true }],
    ["otro-id", { use: "incoming" }],
  ]));
  const { entries } = S.getState().db;
  assert.equal(entries.length, 3);
  assert.equal(at("11:00", entries).description, "Viejo");
  assert.deepEqual(at("11:00", entries).tags, ["A", "B"]);
  assert.equal(at("14:00", entries).id, "otro-id");
});

test("ordena las etiquetas por uso y recuerda su último día", () => {
  S.saveItems([
    meeting("09:00", "10:00", { tags: ["Jira", "SCRUM-1"] }),
    meeting("09:00", "10:00", { date: "2026-12-15", tags: ["Jira"] }),
  ]);
  assert.deepEqual(S.tagOptions(), [
    { name: "Jira", count: 2, last: "2026-12-15" },
    { name: "SCRUM-1", count: 1, last: DAY },
  ]);
  S.removeTheme("tags", "SCRUM-1");
  assert.equal(S.tagOptions().length, 1);
  assert.equal(S.tagOptions(true).length, 2);
  assert.ok(U.isTicket("SCRUM-260") && !U.isTicket("Atlas re-design"));
});

test("quita repetidos sin importar mayúsculas ni espacios", () => {
  assert.deepEqual(U.uniqueNames([" Jira", "jira", "", "Backend", "JIRA "]), ["Jira", "Backend"]);
  assert.deepEqual(U.uniqueNames(["a", "b", "c"], { max: 2, skip: ["A"] }), ["b", "c"]);
  assert.deepEqual(U.splitList("Jira, , Backend "), ["Jira", "Backend"]);
});

test("renombrar una etiqueta llega a todo y no deja duplicados", () => {
  S.saveItems([work({ tags: ["Jira", "Backend"] }), meeting("09:00", "10:00", { tags: ["jira"] })]);
  S.saveRecurring({ name: "Daily", start: "08:00", end: "08:15", generalTheme: "PayComp", tags: ["Jira"] });
  S.startTimer({ generalTheme: "PayComp", tags: ["Jira", "Backend"] });
  const db = S.getState().db;

  const result = L.rename(db, "tags", "jira", "Backend");
  assert.deepEqual(result, { renamed: false, exists: true, name: "Backend" });

  assert.equal(S.renameTheme("tags", "jira", "JIRA").renamed, true);
  const tagsOf = (list) => list.map((record) => record.tags.join(","));
  assert.ok(tagsOf(db.entries).every((tags) => !/jira/.test(tags)));
  assert.deepEqual(tagsOf(db.blocks), ["JIRA,Backend"]);
  assert.deepEqual(tagsOf(db.recurring), ["JIRA"]);
  assert.deepEqual(db.activeTimer.tags, ["JIRA", "Backend"]);
});

/* ---------- Formato 3: temas y etiquetas por id ---------- */

const view = (db) => ({
  entries: db.entries.map((e) => [e.id, e.date, e.start, e.durationSec, e.generalTheme, e.specificTheme, e.description, e.tags.join("|"), e.blockId || ""]).sort(),
  blocks: db.blocks.map((b) => [b.id, b.date, b.start, b.end, b.lunch, b.generalTheme, b.tags.join("|")]).sort(),
  recurring: db.recurring && db.recurring.map((r) => [r.id, r.name, r.generalTheme, r.tags.join("|")]),
  library: L.library(db),
});
const total = (db) => db.entries.reduce((sum, e) => sum + e.durationSec, 0);

test("migra los archivos viejos sin perder nada y el formato nuevo ida y vuelta da lo mismo", () => {
  const dir = path.join(__dirname, "..", "data");
  const files = fs.readdirSync(dir).filter((name) => name.endsWith(".json") && !name.includes("backup"));
  assert.ok(files.length);

  for (const name of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
    const db = Storage.normalizeDB(raw);
    const file = Storage.toFile(db);
    assert.equal(file.version, 3, name);
    assert.equal(file.library, undefined);

    // Mismas entradas, horas y temas (sin importar mayúsculas) que en el archivo viejo.
    const fixed = (raw.entries || []).filter((e) => !e.blockId);
    assert.equal(db.entries.filter(C.isFixed).length, fixed.length, name);
    for (const old of fixed) {
      const now = db.entries.find((e) => e.id === old.id);
      assert.ok(now, `${name}: falta ${old.id}`);
      assert.equal(U.textKey(now.generalTheme), U.textKey(old.generalTheme));
      assert.equal(U.textKey(now.specificTheme), U.textKey(old.specificTheme));
      assert.equal(now.durationSec, Storage.normalizeEntry(old).durationSec);
    }
    for (const type of L.TYPES) {
      const saved = new Set(L.savedNames(db, type).map(U.textKey));
      for (const old of (raw.library || {})[type] || []) assert.ok(saved.has(U.textKey(old)), `${name}: ${old}`);
    }

    // Cada tema o etiqueta está una sola vez y los registros apuntan a ids que existen.
    const ids = new Set(file.themes.map((t) => t.id).concat(file.tags.map((t) => t.id)));
    for (const record of file.records) {
      for (const id of [record.generalId, record.specificId, ...record.tagIds]) assert.ok(id === null || ids.has(id));
    }

    const again = Storage.normalizeDB(JSON.parse(JSON.stringify(file)));
    assert.deepEqual(view(again), view(db), name);
    assert.equal(total(again), total(db));
    assert.deepEqual(Storage.toFile(again), file);
  }
});

test("las entradas del temporizador conservan los segundos y las que pasan de medianoche", () => {
  const db = Storage.normalizeDB({
    entries: [
      { id: "a", date: DAY, start: "10:00", durationSec: 125, generalTheme: "X" },
      { id: "b", date: DAY, start: "23:30", durationSec: 3600, generalTheme: "X" },
    ],
  });
  const file = Storage.toFile(db);
  assert.deepEqual(file.records.map((r) => r.end), ["10:02:05", "00:30"]);
  assert.deepEqual(Storage.normalizeDB(file).entries.map((e) => e.durationSec).sort(), [125, 3600]);
});

test("PayComp y paycomp quedan como un solo tema, con la forma de la biblioteca", () => {
  const db = Storage.normalizeDB({
    library: { general: ["PayComp"] },
    entries: [meeting("09:00", "10:00", { generalTheme: "paycomp " }), meeting("11:00", "12:00", { generalTheme: "Otro" })],
  });
  assert.deepEqual(db.registry.general.map((t) => [t.name, t.saved]), [["PayComp", true], ["Otro", false]]);
  assert.ok(db.entries.every((e) => e.generalTheme !== "paycomp "));

  // Lo que no está guardado ni se usa desaparece solo.
  db.entries = db.entries.filter((e) => e.generalTheme !== "Otro");
  Registry.sync(db);
  assert.deepEqual(db.registry.general.map((t) => t.name), ["PayComp"]);
});

// Otro PC: una copia de la base a través del archivo.
const otherPC = (db) => Storage.parseImport(asFile(db));
const later = () => new Promise((resolve) => setTimeout(resolve, 5));

test("dos PCs: renombrar en uno llega al otro sin conflictos", async () => {
  S.saveItems([meeting("09:00", "10:00", { generalTheme: "Atlas", tags: ["Jira"] })]);
  S.addTheme("general", "Atlas");
  const pc2 = otherPC(S.getState().db);

  await later();
  L.rename(pc2, "general", "Atlas", "Atlas v2");
  L.rename(pc2, "tags", "Jira", "JIRA");
  const comparison = S.compareImport(otherPC(pc2));
  assert.deepEqual([comparison.conflicts.length, comparison.added.length], [0, 0]);

  const result = S.importDB(otherPC(pc2));
  assert.equal(result.themesRenamed, 2);
  const { db } = S.getState();
  assert.deepEqual(L.library(db).general, ["Atlas v2"]);
  assert.equal(db.entries[0].generalTheme, "Atlas v2");
  assert.deepEqual(db.entries[0].tags, ["JIRA"]);
  assert.equal(db.registry.general.length, 1);
});

test("dos PCs: el mismo tema creado en los dos queda uno con el mismo id", () => {
  S.saveItems([meeting("09:00", "10:00", { generalTheme: "Atlas" })]);
  const pc2 = Storage.normalizeDB({ entries: [meeting("11:00", "12:00", { generalTheme: "atlas" })] });
  const ids = [S.getState().db.registry.general[0].id, pc2.registry.general[0].id].sort();

  S.importDB(otherPC(pc2));
  const { db } = S.getState();
  assert.deepEqual(db.registry.general.map((t) => [t.id, t.name]), [[ids[0], "Atlas"]]);
  assert.ok(db.entries.every((e) => e.generalTheme === "Atlas"));

  // Y al devolverlo al otro PC, también queda con ese id.
  const back = Imp.apply(pc2, otherPC(db));
  assert.equal(back.themesRenamed, 0);
  assert.deepEqual(pc2.registry.general.map((t) => t.id), [ids[0]]);
});

test("dos PCs: renombrado distinto en cada uno, gana el más reciente", async () => {
  S.saveItems([meeting("09:00", "10:00", { generalTheme: "Atlas" })]);
  S.addTheme("general", "Atlas");
  const pc2 = otherPC(S.getState().db);

  S.renameTheme("general", "Atlas", "Atlas PC1");
  await later();
  L.rename(pc2, "general", "Atlas", "Atlas PC2");

  S.importDB(otherPC(pc2));
  assert.deepEqual(L.library(S.getState().db).general, ["Atlas PC2"]);

  // Al revés, el archivo viejo no deshace el cambio más nuevo.
  const pc3 = otherPC(S.getState().db);
  Imp.apply(pc3, otherPC(pc2));
  assert.deepEqual(L.library(pc3).general, ["Atlas PC2"]);
});

test("dos PCs: quitar de la biblioteca en uno se respeta en el otro", async () => {
  S.saveItems([meeting("09:00", "10:00", { generalTheme: "Atlas" })]);
  S.addThemes("general", ["Atlas", "Viejo"]);
  const pc2 = otherPC(S.getState().db);

  await later();
  L.remove(pc2, "general", "Atlas");
  L.remove(pc2, "general", "Viejo");
  S.importDB(otherPC(pc2));
  const { db } = S.getState();
  assert.deepEqual(L.library(db).general, []);
  // Atlas se sigue usando. Viejo ya no sale en las sugerencias, pero queda
  // marcado como quitado para que un tercer PC también se entere.
  assert.deepEqual(L.names(db).general, ["Atlas"]);
  assert.ok(db.registry.general.find((t) => t.name === "Viejo").removed);

  // Volver a guardarlo lo recupera con el mismo id.
  const id = db.registry.general.find((t) => t.name === "Viejo").id;
  S.addTheme("general", "viejo");
  assert.equal(S.getState().db.registry.general.find((t) => t.id === id).saved, true);
});

test("la meta diaria viaja en la base", () => {
  assert.ok(S.setDailyGoal(7.5));
  assert.equal(Storage.toFile(S.getState().db).settings.goalHours, 7.5);
  assert.equal(Storage.normalizeDB(Storage.toFile(S.getState().db)).settings.goalHours, 7.5);
});

