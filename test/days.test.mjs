// Marcas de día: horas extra, jornada parcial y días no laborables.
import test from "node:test";
import assert from "node:assert/strict";

import { Paste } from "../public/js/core/paste.js";
import { Prompt } from "../public/js/core/prompt.js";
import { Days } from "../public/js/data/days.js";
import { Merge } from "../public/js/data/merge.js";
import { Storage } from "../public/js/data/storage.js";
import { State as S } from "../public/js/data/state.js";

const server = { data: {}, version: 0 };
globalThis.dispatchEvent = () => {};
globalThis.fetch = async (url, { method, headers, body } = {}) => {
  const reply = (status, data) => ({
    ok: status === 200, status, json: async () => structuredClone(data),
    headers: new Headers({ ETag: `"${server.version}"` }),
  });
  if (method !== "PUT") return headers["If-None-Match"] === `"${server.version}"` ? reply(304) : reply(200, server.data);
  if (headers["If-Match"] !== `"${server.version}"`) return reply(409, {});
  server.data = JSON.parse(body);
  server.version += 1;
  return reply(200, { ok: true });
};
const idle = () => new Promise((resolve) => setTimeout(resolve, 10));

test.beforeEach(async () => {
  Object.assign(server, { data: {}, version: 0 });
  await S.init();
});

test("el texto pegado entiende horas extra, jornada parcial y festivos", () => {
  const { items, days, problems } = Paste.parse([
    "23/12/2026",
    "extra 5pm-6pm: Revisar en stage con el equipo (Diego y Andrés)",
    "8am-6pm* | PayComp | Desarrollo | Ajustes",
    "24/12/2026",
    "jornada 8am-12pm: Nochebuena, medio día",
    "25/12/2026",
    "festivo: Navidad",
    "26/12/2026",
    "festivo",
  ].join("\n"), "2026-01-01");

  assert.deepEqual(problems, []);
  assert.equal(items.length, 1);
  assert.deepEqual(days.map(({ line, ...mark }) => mark), [
    { date: "2026-12-23", overtime: [{ start: "17:00", end: "18:00", reason: "Revisar en stage con el equipo (Diego y Andrés)" }] },
    { date: "2026-12-24", kind: "partial", start: "08:00", end: "12:00", reason: "Nochebuena, medio día" },
    { date: "2026-12-25", kind: "off", reason: "Navidad" },
    { date: "2026-12-26", kind: "off", reason: "" },
  ]);
});

test("las horas extra y la jornada parcial piden rango y motivo", () => {
  const { problems } = Paste.parse("extra 5pm-6pm\njornada 8am: algo\nextra 6pm-5pm: al revés", "2026-12-23");
  assert.deepEqual(problems.map((p) => p.line), [1, 2, 3]);
  assert.match(problems[0].message, /motivo/);
});

test("las instrucciones para la IA traen las marcas del día en el formato que se pega", () => {
  const text = Prompt.build({ date: "2026-12-23" });
  const lines = text.split("\n").filter((line) => /^(extra|jornada|festivo)\b/.test(line));
  assert.equal(lines.length, 3);
  for (const line of lines) {
    const { days, problems } = Paste.parse(line.replace("motivo", "Motivo de prueba"), "2026-12-23");
    assert.deepEqual(problems, [], line);
    assert.equal(days.length, 1);
  }
});

test("lo esperado de cada día: meta, fin de semana, jornada parcial y no laborable", () => {
  const db = {
    days: Days.normalizeList([
      { date: "2026-12-24", kind: "partial", start: "08:00", end: "12:00", reason: "Medio día" },
      { date: "2026-12-25", kind: "off", reason: "Navidad" },
      { date: "2026-12-23", overtime: [{ start: "17:00", end: "18:00", reason: "Stage" }] },
    ], "x"),
  };
  assert.equal(Days.expectedSeconds(db, "2026-12-22", 8), 8 * 3600);
  assert.equal(Days.expectedSeconds(db, "2026-12-26", 8), 0, "sábado");
  assert.equal(Days.expectedSeconds(db, "2026-12-27", 8), 0, "domingo");
  assert.equal(Days.expectedSeconds(db, "2026-12-24", 8), 4 * 3600);
  assert.equal(Days.expectedSeconds(db, "2026-12-25", 8), 0);
  assert.equal(Days.expectedSeconds(db, "2026-12-23", 8), 8 * 3600, "la hora extra no cambia lo esperado");
  assert.equal(Days.overtimeBetween(db, "2026-12-01", "2026-12-31"), 3600);
});

test("una marca sin nada que marcar no se guarda, y las inválidas se avisan", () => {
  assert.equal(Days.normalize({ date: "2026-12-22", kind: "normal", overtime: [] }, "x"), null);
  assert.equal(Days.normalize({ date: "2026-13-40", kind: "off" }, "x"), null);
  assert.match(Days.validate({ kind: "partial", start: "08:00", end: "12:00", reason: "" }).message, /por qué/);
  assert.match(Days.validate({ kind: "normal", overtime: [
    { start: "17:00", end: "18:00", reason: "a" }, { start: "17:30", end: "19:00", reason: "b" },
  ] }).message, /cruzar/);
  assert.equal(Days.validate({ kind: "off", reason: "", overtime: [] }), null);
});

test("las marcas se guardan en el servidor, se leen igual y se recortan por período", async () => {
  S.setDay("2026-12-23", { kind: "normal", overtime: [{ start: "17:00", end: "18:00", reason: "Revisar en stage" }] });
  S.saveDayMarks([{ date: "2026-12-25", kind: "off", reason: "Navidad" }]);
  S.saveDayMarks([{ date: "2026-12-23", overtime: [{ start: "19:00", end: "19:30", reason: "Despliegue" }] }]);
  await idle();

  assert.deepEqual(server.data.days.map((d) => [d.date, d.kind, d.overtime.length]), [
    ["2026-12-23", "normal", 2],
    ["2026-12-25", "off", 0],
  ]);
  const again = Storage.normalizeDB(structuredClone(server.data));
  assert.deepEqual(Storage.toFile(again).days, server.data.days);
  assert.deepEqual(Storage.sliceDB(again, { from: "2026-12-24", to: "2026-12-31" }).days.map((d) => d.date), ["2026-12-25"]);

  // Quitar todas las marcas de un día lo borra.
  S.setDay("2026-12-25", { kind: "normal", overtime: [] });
  await idle();
  assert.deepEqual(server.data.days.map((d) => d.date), ["2026-12-23"]);
});

test("dos pestañas: las marcas de días distintos se conservan", () => {
  const day = (date, reason, updatedAt) => ({ id: date, date, kind: "off", reason, overtime: [], updatedAt });
  const base = { days: [day("2026-12-25", "Navidad", "2026-12-01T00:00:00Z")] };
  const local = { days: [...base.days, day("2026-12-31", "Fin de año", "2026-12-02T00:00:00Z")] };
  const remote = { days: [] }; // la otra quitó la de Navidad
  const merged = Merge.merge(base, local, remote);
  assert.deepEqual(merged.days.map((d) => d.date), ["2026-12-31"]);
});

test("importar trae las marcas: gana la más reciente de cada fecha", () => {
  S.saveDayMarks([
    { date: "2026-12-25", kind: "off", reason: "Viejo" },
    { date: "2026-12-31", kind: "off", reason: "Más nuevo aquí" },
  ]);
  const later = new Date(Date.now() + 60000).toISOString();
  S.importDB(Storage.normalizeDB({
    version: 3,
    days: [
      { date: "2026-12-25", kind: "off", reason: "Navidad", updatedAt: later },
      { date: "2026-12-31", kind: "off", reason: "Viejo del archivo", updatedAt: "2026-01-01T00:00:00Z" },
      { date: "2026-12-24", kind: "partial", start: "08:00", end: "12:00", reason: "Medio día", updatedAt: later },
    ],
  }));
  assert.deepEqual(S.getDays().map((d) => [d.date, d.reason]), [
    ["2026-12-24", "Medio día"], ["2026-12-25", "Navidad"], ["2026-12-31", "Más nuevo aquí"],
  ]);
});
