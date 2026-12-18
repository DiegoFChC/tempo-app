/* ==========================================================================
   Tempo — registro de temas y etiquetas

   Cada tema general, tema específico y etiqueta existe una sola vez, con un
   id que no cambia aunque se renombre. En el archivo los registros apuntan a
   ese id; en memoria llevan el nombre, para que la pantalla no cambie.

   Elemento: { id, name, saved, updatedAt, removed? }. saved: está en la
   biblioteca. removed: se quitó de la biblioteca; se conserva para que el
   otro PC se entere al importar. Lo que nunca se guardó y ya no se usa
   desaparece solo (sync).
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;

  const TYPES = ["general", "specific", "tags"];
  const FIELDS = { general: "generalTheme", specific: "specificTheme" };
  const key = U.textKey;

  function empty() {
    return { general: [], specific: [], tags: [] };
  }

  function clean(name) {
    return String(name || "").replace(/\s+/g, " ").trim().slice(0, 80);
  }

  function create(name, saved = false, updatedAt = new Date().toISOString()) {
    return { id: U.uid(), name: clean(name), saved, updatedAt };
  }

  function namesOf(record, type) {
    if (!record) return [];
    return type === "tags" ? (Array.isArray(record.tags) ? record.tags : []) : [record[FIELDS[type]]];
  }

  // Todo lo que lleva nombres: entradas, bloques, tareas repetidas y temporizador.
  function holders(db) {
    const list = db.entries.concat(db.blocks, db.recurring || []);
    if (db.activeTimer) list.push(db.activeTimer);
    return list;
  }

  // Cambia los nombres de un registro con map(nombre) y dice si alguno cambió.
  function mapNames(record, type, map) {
    if (type !== "tags") {
      const field = FIELDS[type];
      const next = record[field] ? map(record[field]) : record[field];
      if (next === record[field]) return false;
      record[field] = next;
      return true;
    }
    if (!Array.isArray(record.tags) || !record.tags.length) return false;
    const next = U.uniqueNames(record.tags.map(map), { clean });
    if (next.join("\n") === record.tags.join("\n")) return false;
    record.tags = next;
    return true;
  }

  function find(db, type, name) {
    const k = key(name);
    return k ? db.registry[type].find((item) => key(item.name) === k) || null : null;
  }

  function byId(db, type, id) {
    return db.registry[type].find((item) => item.id === id) || null;
  }

  function saved(db, type) {
    return db.registry[type].filter((item) => item.saved);
  }

  // Lo busca y, si no existe, lo crea (sin guardarlo en la biblioteca).
  function ensure(db, type, name) {
    const found = find(db, type, name);
    if (found || !clean(name)) return found;
    const item = create(name);
    db.registry[type].push(item);
    return item;
  }

  // Deja el registro al día con lo que se usa:
  // - crea lo que falte,
  // - escribe cada nombre como está en el registro (PayComp y paycomp son uno),
  // - quita lo que no está guardado ni se usa.
  function sync(db) {
    if (!db.registry) db.registry = empty();
    const list = holders(db);

    for (const type of TYPES) {
      const index = new Map();
      const items = [];
      for (const item of db.registry[type]) {
        const k = key(item.name);
        if (!k || index.has(k)) continue;
        index.set(k, item);
        items.push(item);
      }

      const used = new Set();
      const canonical = (name) => {
        const k = key(name);
        if (!k) return name;
        let item = index.get(k);
        if (!item) {
          item = create(name);
          index.set(k, item);
          items.push(item);
        }
        used.add(k);
        return item.name;
      };

      for (const record of list) mapNames(record, type, canonical);
      db.registry[type] = items.filter((item) => item.saved || item.removed || used.has(key(item.name)));
    }

    return db;
  }

  App.Registry = {
    TYPES,
    FIELDS,
    empty,
    clean,
    create,
    namesOf,
    holders,
    mapNames,
    find,
    byId,
    saved,
    ensure,
    sync,
  };
})(window);
