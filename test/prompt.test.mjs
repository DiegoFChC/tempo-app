import test from "node:test";
import assert from "node:assert/strict";

import { Paste } from "../public/js/core/paste.js";
import { Prompt } from "../public/js/core/prompt.js";

const section = (text, from, to) => text.split(`${from}\n`)[1].split(`\n\n${to}`)[0];

test("el ejemplo de las instrucciones para la IA se puede pegar, también en bloque de código", () => {
  const text = Prompt.build({ date: "2026-12-14" });
  const example = section(text, "EJEMPLO", "LO QUE HICE");
  const { items, problems } = Paste.parse(`\`\`\`text\n${example}\n\`\`\``, "2020-01-01");

  assert.deepEqual(problems, []);
  assert.deepEqual(items.map((i) => [i.date, i.start, i.end, i.flexible]), [
    ["2026-12-14", "09:30", "09:45", false],
    ["2026-12-14", "08:00", "17:00", true],
  ]);
  assert.equal(items[1].lunch, "13:00");
  assert.deepEqual(items[1].tags, ["ABC-123", "Backend"]);
  assert.ok(!text.includes("NOMBRES QUE YA USO"));
});

test("las instrucciones llevan los nombres y las tareas repetidas en el mismo formato", () => {
  const text = Prompt.build({
    date: "2026-12-14", general: ["PayComp"], specific: ["Reuniones"], tags: ["Daily"],
    recurring: [{ name: "Daily", start: "09:30", end: "09:40", generalTheme: "PayComp", specificTheme: "", description: "Con\nequipo", tags: ["Daily"] }],
  });
  assert.match(text, /Temas generales: PayComp\n/);
  const line = text.split("\n").find((l) => l.startsWith("- Daily: ")).slice("- Daily: ".length);
  const { items, problems } = Paste.parse(line, "2026-12-14");
  assert.deepEqual(problems, []);
  assert.deepEqual([items[0].start, items[0].end, items[0].description, items[0].tags], ["09:30", "09:40", "Con equipo", ["Daily"]]);
});
