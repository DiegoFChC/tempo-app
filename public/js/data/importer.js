/* ==========================================================================
   Tempo — importar: comparar el archivo con lo guardado y combinarlos
   ========================================================================== */

import { Schedule as C } from "../core/schedule.js";
import { Utils as U } from "../core/utils.js";
import { Library as L } from "./library.js";
import { Registry as R } from "./registry.js";
import { Storage as Store } from "./storage.js";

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

function newer(a, b) {
  return Date.parse(a.updatedAt) > Date.parse(b.updatedAt);
}

// Une el registro de temas y etiquetas del archivo con el propio. Cambia los
// dos lados: después, el mismo tema se escribe igual en ambos.
// - Mismo id (ya se habían sincronizado): gana el cambio más reciente,
//   también si se renombró.
// - Mismo nombre con otro id (se creó en los dos): queda uno, con el id menor
//   para que los dos PCs terminen con el mismo.
// - Si no está, se agrega.
function reconcile(db, incoming) {
  const stats = { added: 0, renamed: 0 };

  for (const type of R.TYPES) {
    const local = db.registry[type];
    const localRenames = new Map();
    const incomingNames = new Map();

    for (const remote of incoming.registry[type]) {
      let item = local.find((candidate) => candidate.id === remote.id);

      if (item) {
        if (newer(remote, item)) {
          if (item.name !== remote.name) {
            // Otro elemento propio con ese nombre se une a este.
            const twin = R.find(db, type, remote.name);
            if (twin && twin !== item) {
              item.saved = item.saved || twin.saved;
              local.splice(local.indexOf(twin), 1);
            }
            localRenames.set(U.textKey(item.name), remote.name);
            item.name = remote.name;
            stats.renamed += 1;
          }
          if (remote.saved && !item.saved) stats.added += 1;
          item.saved = remote.saved;
          if (remote.removed) item.removed = true;
          else delete item.removed;
          item.updatedAt = remote.updatedAt;
        }
      } else {
        item = R.find(db, type, remote.name);
        if (item) {
          if (remote.saved && !item.saved) stats.added += 1;
          if (newer(remote, item) && remote.removed && !remote.saved) {
            item.saved = false;
            item.removed = true;
          } else if (remote.saved) {
            item.saved = true;
            delete item.removed;
          }
          if (remote.id < item.id) item.id = remote.id;
          if (newer(remote, item)) item.updatedAt = remote.updatedAt;
        } else {
          item = { ...remote };
          local.push(item);
          if (item.saved) stats.added += 1;
        }
      }

      incomingNames.set(U.textKey(remote.name), item.name);
    }

    if (localRenames.size) {
      for (const record of R.holders(db)) {
        R.mapNames(record, type, (name) => localRenames.get(U.textKey(name)) || name);
      }
    }
    for (const record of R.holders(incoming)) {
      R.mapNames(record, type, (name) => incomingNames.get(U.textKey(name)) || name);
    }
  }

  // Lo guardado no pasa del límite: lo que sobra queda como usado.
  for (const type of R.TYPES) {
    const extra = R.saved(db, type).slice(Store.MAX_THEMES);
    for (const item of extra) {
      item.saved = false;
      item.removed = true;
    }
    stats.added -= extra.length;
  }

  // La limpieza (sync) la hace el guardado, cuando ya están los registros.
  return stats;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

// Cruza el archivo con lo guardado, por id o por día y hora de inicio.
// No cambia nada: trabaja sobre copias.
function compare(db, incoming) {
  const own = clone(db);
  const theirs = clone(incoming);
  reconcile(own, theirs);
  return compareRecords(own, theirs);
}

function compareRecords(db, incoming) {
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
function apply(db, source, choices = new Map()) {
  const incoming = clone(source);
  const themes = reconcile(db, incoming);
  const { added, same, conflicts } = compareRecords(db, incoming);
  const map = new Map(records(db).map((record) => [record.id, record]));
  const applied = added.slice();
  let updated = 0;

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

  // Marcas de día: por fecha, gana la más reciente.
  if (Array.isArray(incoming.days) && incoming.days.length) {
    const list = new Map((db.days || []).map((day) => [day.date, day]));
    for (const day of incoming.days) {
      const existing = list.get(day.date);
      if (!existing || Date.parse(day.updatedAt) > Date.parse(existing.updatedAt)) {
        list.set(day.date, day);
      }
    }
    db.days = Array.from(list.values()).sort((a, b) => a.date.localeCompare(b.date));
  }

  const merged = Array.from(map.values());
  db.entries = merged.filter((record) => !record.lunch);
  db.blocks = merged.filter((record) => record.lunch);

  if (!db.activeTimer && incoming.activeTimer) {
    db.activeTimer = incoming.activeTimer;
  }

  const themesAdded = themes.added + L.keepTags(db, applied);

  return {
    added: added.length,
    updated,
    same,
    total: incoming.entries.length,
    themesAdded,
    themesRenamed: themes.renamed,
  };
}

export const Importer = { reconcile, compare, resolve, apply };
