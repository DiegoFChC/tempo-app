// Filtros del registro: texto, tema, etiqueta y fechas.
import test from "node:test";
import assert from "node:assert/strict";

import { Queries as Q } from "../public/js/data/queries.js";

const entry = (id, date, generalTheme, tags, description = "") => ({
  id, date, start: "09:00", createdAt: id, generalTheme, specificTheme: "", description, tags, durationSec: 600,
});
const db = {
  entries: [
    entry("a", "2026-12-20", "PayComp", ["Daily"], "Reunion daily"),
    entry("b", "2026-12-22", "PayComp", ["Jira", "SCRUM-260"], "Ajustes"),
    entry("c", "2026-12-24", "Onix interno", ["daily"], "Reunion daily"),
  ],
};
const ids = (filters) =>
  Q.filtered(db, { query: "", general: "all", tag: "all", range: "all", from: "", to: "", ...filters }).map((e) => e.id).sort();

test("filtra por etiqueta sin importar mayúsculas", () => {
  assert.deepEqual(ids({ tag: "Daily" }), ["a", "c"]);
  assert.deepEqual(ids({ tag: "SCRUM-260" }), ["b"]);
});

test("filtra por fechas: desde, hasta o las dos", () => {
  assert.deepEqual(ids({ range: "custom", from: "2026-12-21", to: "2026-12-23" }), ["b"]);
  assert.deepEqual(ids({ range: "custom", from: "2026-12-22" }), ["b", "c"]);
  assert.deepEqual(ids({ range: "custom", to: "2026-12-22" }), ["a", "b"]);
  assert.deepEqual(ids({ range: "custom", from: "2026-12-24", to: "2026-12-24" }), ["c"]);
});

test("los filtros se combinan", () => {
  assert.deepEqual(ids({ tag: "Daily", general: "PayComp" }), ["a"]);
  assert.deepEqual(ids({ query: "daily", range: "custom", from: "2026-12-23" }), ["c"]);
  assert.equal(Q.rangeLabel("custom", { range: "custom", from: "2026-12-21", to: "2026-12-23" }).includes("–"), true);
});
