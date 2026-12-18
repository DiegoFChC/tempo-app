/* ==========================================================================
   Tempo — importar: comparar el archivo con lo guardado y combinarlos
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const C = App.Schedule;
  const Store = App.Storage;
  const L = App.Library;

  // Entradas fijas y bloques comparten ids: convertir uno en otro conserva el suyo.
  function records(db) {
    return db.entries.filter(C.isFixed).concat(db.blocks);
  }

  // Lo que se compara al importar, tal como se muestra.
  function describe(record) {
    const end = record.lunch ? record.end : U.endTime(record.start, record.durationSec);
    const lunch = { auto: "automático", none: "sin almuerzo" }[record.lunch];
    return {
      Fecha: record.date,
      Horario: C.formatRange(record.start, end),
      Tipo: record.lunch
        ? `Bloque ajustable · almuerzo: ${lunch || C.formatTime(record.lunch)}`
        : "Entrada individual",
      "Tema general": record.generalTheme,
      "Tema específico": record.specificTheme,
      Descripción: record.description,
    };
  }

  function sameTags(a, b) {
    const keys = (tags) => tags.map(U.textKey).sort().join("\n");
    return keys(a) === keys(b);
  }

  // Cruza el archivo con lo guardado, por id o por día y hora de inicio.
  function compare(db, incoming) {
    const current = records(db);
    const byId = new Map(current.map((record) => [record.id, record]));
    const incomingIds = new Set(records(incoming).map((record) => record.id));
    const slot = (record) => `${record.date} ${record.start} ${record.lunch ? "bloque" : "fija"}`;
    const bySlot = new Map(
      current.filter((record) => !incomingIds.has(record.id)).map((record) => [slot(record), record])
    );
    const result = { added: [], same: 0, conflicts: [] };

    for (const record of records(incoming)) {
      let existing = byId.get(record.id);
      if (!existing) {
        existing = bySlot.get(slot(record));
        bySlot.delete(slot(record));
      }

      if (!existing) {
        result.added.push(record);
        continue;
      }

      const before = describe(existing);
      const after = describe(record);
      const fields = Object.keys(before).filter((key) => before[key] !== after[key]);
      const tagsDiffer = !sameTags(existing.tags, record.tags);

      if (!fields.length && !tagsDiffer) {
        result.same += 1;
        continue;
      }

      result.conflicts.push({
        id: record.id,
        current: existing,
        incoming: record,
        fields: fields.map((key) => ({ key, current: before[key], incoming: after[key] })),
        tagsDiffer,
        newer: Date.parse(record.updatedAt) > Date.parse(existing.updatedAt) ? "incoming" : "current",
      });
    }

    result.conflicts.sort((a, b) =>
      `${a.current.date} ${a.current.start}`.localeCompare(`${b.current.date} ${b.current.start}`)
    );
    return result;
  }

  // Cómo queda un registro según lo elegido: { use: "current" | "incoming", joinTags }.
  function resolve(conflict, choice = {}) {
    const use = choice.use || conflict.newer;
    const chosen = conflict[use];
    if (!choice.joinTags || !conflict.tagsDiffer) return chosen;

    const tags = Store.normalizeTags(conflict.current.tags.concat(conflict.incoming.tags));
    return { ...chosen, tags, updatedAt: new Date().toISOString() };
  }

  // Combina el archivo con la base. choices: Map de id del archivo a elección;
  // sin elección gana el más reciente.
  function apply(db, incoming, choices = new Map()) {
    const { added, same, conflicts } = compare(db, incoming);
    const map = new Map(records(db).map((record) => [record.id, record]));
    const applied = added.slice();
    let updated = 0;
    let themesAdded = 0;

    for (const record of added) map.set(record.id, record);

    for (const conflict of conflicts) {
      const result = resolve(conflict, choices.get(conflict.id));
      if (result === conflict.current) continue;
      map.delete(conflict.current.id);
      map.set(result.id, result);
      applied.push(result);
      updated += 1;
    }

    if (incoming.recurring) {
      const list = new Map((db.recurring || []).map((item) => [item.id, item]));
      for (const item of incoming.recurring) {
        const existing = list.get(item.id);
        if (!existing || Date.parse(item.updatedAt) > Date.parse(existing.updatedAt)) {
          list.set(item.id, item);
        }
      }
      db.recurring = Array.from(list.values());
    }

    const merged = Array.from(map.values());
    db.entries = merged.filter((record) => !record.lunch);
    db.blocks = merged.filter((record) => record.lunch);

    if (!db.activeTimer && incoming.activeTimer) {
      db.activeTimer = incoming.activeTimer;
    }

    const incomingLibrary = incoming.library || {};
    for (const type of L.TYPES) themesAdded += L.merge(db, type, incomingLibrary[type] || []);
    themesAdded += L.keepTags(db, applied);

    return { added: added.length, updated, same, total: incoming.entries.length, themesAdded };
  }

  App.Importer = { compare, resolve, apply };
})(window);
