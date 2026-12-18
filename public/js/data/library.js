/* ==========================================================================
   Tempo — biblioteca de temas y etiquetas

   Funciones sobre la base (db) que no guardan: quien las llama hace commit.
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const Store = App.Storage;

  const R = App.Registry;
  const TYPES = R.TYPES;
  const key = U.textKey;
  const collator = new Intl.Collator("es");
  const clean = R.clean;
  const namesOf = R.namesOf;

  function nowISO() {
    return new Date().toISOString();
  }

  // Nombres guardados en la biblioteca, por tipo.
  function savedNames(db, type) {
    return R.saved(db, type).map((item) => item.name);
  }

  function library(db) {
    return { general: savedNames(db, "general"), specific: savedNames(db, "specific"), tags: savedNames(db, "tags") };
  }

  function savedCount(db, type) {
    return R.saved(db, type).length;
  }

  // Lo pone en la biblioteca, creándolo si hace falta. Devuelve el resultado de add.
  function keep(db, type, name) {
    const found = R.find(db, type, name);
    if (found && found.saved) return { added: false, name: found.name, exists: true };
    if (savedCount(db, type) >= Store.MAX_THEMES) return { added: false, name, limited: true };

    const item = found || R.ensure(db, type, name);
    item.saved = true;
    delete item.removed;
    item.updatedAt = nowISO();
    return { added: true, name: item.name };
  }

  // Cuántas entradas usan cada nombre.
  function usage(db, type) {
    const map = new Map();

    for (const entry of db.entries) {
      for (const raw of namesOf(entry, type)) {
        const name = clean(raw);
        if (!name) continue;
        const current = map.get(key(name)) || { name, count: 0 };
        current.count += 1;
        map.set(key(name), current);
      }
    }

    return Array.from(map.values());
  }

  function usageAll(db) {
    return { general: usage(db, "general"), specific: usage(db, "specific"), tags: usage(db, "tags") };
  }

  // Lo guardado en la biblioteca, lo más usado primero.
  function sorted(db, type, usageByType = usageAll(db)) {
    const counts = new Map(usageByType[type].map((item) => [key(item.name), item.count]));
    return savedNames(db, type)
      .map((name) => ({ name, count: counts.get(key(name)) || 0 }))
      .sort((a, b) => b.count - a.count || collator.compare(a.name, b.name));
  }

  // Todos los nombres conocidos: biblioteca, registro y temporizador.
  function names(db) {
    const sources = db.activeTimer ? db.entries.concat(db.activeTimer) : db.entries;
    const list = (type) =>
      U.uniqueNames(savedNames(db, type).concat(sources.flatMap((record) => namesOf(record, type))), {
        clean,
      }).sort(collator.compare);

    return { general: list("general"), specific: list("specific"), tags: list("tags") };
  }

  // Etiquetas con su uso y último día: las de la biblioteca o, con all, también las usadas.
  function tagOptions(db, all) {
    const seen = new Map();
    for (const entry of db.entries) {
      for (const tag of entry.tags || []) {
        const item = seen.get(key(tag)) || { count: 0, last: "" };
        item.count += 1;
        if (entry.date > item.last) item.last = entry.date;
        seen.set(key(tag), item);
      }
    }

    return (all ? names(db).tags : savedNames(db, "tags"))
      .map((name) => ({ name, count: 0, last: "", ...seen.get(key(name)) }))
      .sort((a, b) => b.count - a.count || collator.compare(a.name, b.name));
  }

  function has(db, type, name) {
    if (!TYPES.includes(type)) return false;
    const item = R.find(db, type, name);
    return Boolean(item && item.saved);
  }

  function add(db, type, rawName) {
    if (!TYPES.includes(type)) return { added: false };
    const name = clean(rawName);
    if (!name) return { added: false };
    return keep(db, type, name);
  }

  function addMany(db, type, list) {
    const result = { added: 0, skipped: 0, limited: 0 };
    if (!TYPES.includes(type)) return result;

    for (const raw of Array.isArray(list) ? list : []) {
      const name = clean(raw);
      if (!name) continue;
      const one = keep(db, type, name);
      if (one.added) result.added += 1;
      else if (one.exists) result.skipped += 1;
      else result.limited += 1;
    }

    return result;
  }

  // Las etiquetas de un registro se guardan solas en la biblioteca. Devuelve cuántas.
  function keepTags(db, records) {
    const names = U.uniqueNames(records.flatMap((record) => record.tags || []), { clean });
    return names.filter((name) => keep(db, "tags", name).added).length;
  }

  // Renombra: el elemento conserva su id y todo lo que lo usa cambia de nombre.
  function rename(db, type, oldName, newName) {
    if (!TYPES.includes(type)) return { renamed: false };

    const from = clean(oldName);
    const to = clean(newName);
    if (!from || !to) return { renamed: false, invalid: true };

    const item = R.find(db, type, from);
    if (!item || !item.saved) return { renamed: false, missing: true };

    const other = R.find(db, type, to);
    if (other && other !== item) {
      if (other.saved) return { renamed: false, exists: true, name: to };
      // Un nombre usado pero no guardado se une a este.
      db.registry[type] = db.registry[type].filter((entry) => entry !== other);
    }
    if (item.name === to) return { renamed: false, unchanged: true, name: to };

    const keys = new Set([key(item.name), key(to)]);
    item.name = to;
    item.updatedAt = nowISO();

    const map = (name) => (keys.has(key(name)) ? to : name);
    let entriesUpdated = 0;
    for (const record of R.holders(db)) {
      if (!R.mapNames(record, type, map) || record === db.activeTimer) continue;
      record.updatedAt = nowISO();
      // Solo cuentan las entradas, no los bloques ni las tareas repetidas.
      if (record.date && !record.lunch) entriesUpdated += 1;
    }

    return { renamed: true, name: to, entriesUpdated };
  }

  // Sale de la biblioteca. Queda marcado para que el otro PC también lo quite.
  function remove(db, type, name) {
    if (!TYPES.includes(type)) return false;
    const item = R.find(db, type, name);
    if (!item || !item.saved) return false;
    item.saved = false;
    item.removed = true;
    item.updatedAt = nowISO();
    return true;
  }

  function clear(db) {
    let changed = false;
    for (const type of TYPES) {
      for (const item of R.saved(db, type)) {
        item.saved = false;
        item.removed = true;
        item.updatedAt = nowISO();
        changed = true;
      }
    }
    return changed;
  }

  // Nombres usados en el registro que no están en la biblioteca.
  function unsaved(db, type) {
    if (!TYPES.includes(type)) return [];
    return usage(db, type)
      .filter((item) => !has(db, type, item.name))
      .map((item) => item.name);
  }

  App.Library = {
    TYPES,
    library,
    savedNames,
    usageAll,
    sorted,
    names,
    tagOptions,
    has,
    add,
    addMany,
    keepTags,
    rename,
    remove,
    clear,
    unsaved,
  };
})(window);
