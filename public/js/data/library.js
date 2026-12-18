/* ==========================================================================
   Tempo — biblioteca de temas y etiquetas

   Funciones sobre la base (db) que no guardan: quien las llama hace commit.
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const Store = App.Storage;

  const TYPES = ["general", "specific", "tags"];
  const FIELDS = { general: "generalTheme", specific: "specificTheme" };
  const key = U.textKey;
  const collator = new Intl.Collator("es");

  function clean(name) {
    return String(name || "").trim().slice(0, 80);
  }

  function namesOf(record, type) {
    return type === "tags" ? (Array.isArray(record.tags) ? record.tags : []) : [record[FIELDS[type]]];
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
    return (db.library[type] || [])
      .map((name) => ({ name, count: counts.get(key(name)) || 0 }))
      .sort((a, b) => b.count - a.count || collator.compare(a.name, b.name));
  }

  // Todos los nombres conocidos: biblioteca, registro y temporizador.
  function names(db) {
    const sources = db.activeTimer ? db.entries.concat(db.activeTimer) : db.entries;
    const list = (type) =>
      U.uniqueNames((db.library[type] || []).concat(sources.flatMap((record) => namesOf(record, type))), {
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

    return (all ? names(db).tags : db.library.tags)
      .map((name) => ({ name, count: 0, last: "", ...seen.get(key(name)) }))
      .sort((a, b) => b.count - a.count || collator.compare(a.name, b.name));
  }

  function has(db, type, name) {
    return TYPES.includes(type) && db.library[type].some((item) => key(item) === key(name));
  }

  function add(db, type, rawName) {
    if (!TYPES.includes(type)) return { added: false };

    const name = clean(rawName);
    if (!name) return { added: false };

    const library = db.library[type];
    if (library.some((item) => key(item) === key(name))) return { added: false, name, exists: true };
    if (library.length >= Store.MAX_THEMES) return { added: false, name, limited: true };

    library.push(name);
    return { added: true, name };
  }

  function addMany(db, type, list) {
    if (!TYPES.includes(type)) return { added: 0, skipped: 0, limited: 0 };

    const library = db.library[type];
    const seen = new Set(library.map(key));
    const result = { added: 0, skipped: 0, limited: 0 };

    for (const raw of Array.isArray(list) ? list : []) {
      const name = clean(raw);
      if (!name) continue;

      if (seen.has(key(name))) {
        result.skipped += 1;
      } else if (library.length >= Store.MAX_THEMES) {
        result.limited += 1;
      } else {
        seen.add(key(name));
        library.push(name);
        result.added += 1;
      }
    }

    return result;
  }

  // Agrega a la biblioteca nombres que no tenga, sin pasar del límite. Devuelve cuántos.
  function merge(db, type, list) {
    const library = db.library[type];
    const fresh = U.uniqueNames(list, { clean, skip: library, max: Store.MAX_THEMES - library.length });
    library.push(...fresh);
    return fresh.length;
  }

  // Las etiquetas nuevas de un registro se guardan solas en la biblioteca.
  function keepTags(db, records) {
    return merge(db, "tags", records.flatMap((record) => record.tags || []));
  }

  // Renombra en la biblioteca y en todo lo que usa el nombre.
  function rename(db, type, oldName, newName) {
    if (!TYPES.includes(type)) return { renamed: false };

    const from = clean(oldName);
    const to = clean(newName);
    if (!from || !to) return { renamed: false, invalid: true };

    const library = db.library[type];
    const index = library.findIndex((item) => key(item) === key(from));
    if (index === -1) return { renamed: false, missing: true };
    if (library.some((item, i) => i !== index && key(item) === key(to))) {
      return { renamed: false, exists: true, name: to };
    }
    if (library[index] === to) return { renamed: false, unchanged: true, name: to };

    library[index] = to;

    // Cambia el nombre en un registro y dice si cambió.
    const swap = (record) => {
      if (type !== "tags") {
        if (key(record[FIELDS[type]]) !== key(from)) return false;
        record[FIELDS[type]] = to;
        return true;
      }
      if (!Array.isArray(record.tags) || !record.tags.some((tag) => key(tag) === key(from))) return false;
      record.tags = U.uniqueNames(
        record.tags.map((tag) => (key(tag) === key(from) ? to : tag)),
        { clean }
      );
      return true;
    };

    let entriesUpdated = 0;
    for (const record of db.entries.concat(db.blocks, db.recurring || [])) {
      if (!swap(record)) continue;
      record.updatedAt = new Date().toISOString();
      // Solo cuentan las entradas, no los bloques ni las tareas repetidas.
      if (record.date && !record.lunch) entriesUpdated += 1;
    }
    if (db.activeTimer) swap(db.activeTimer);

    return { renamed: true, name: to, entriesUpdated };
  }

  function remove(db, type, name) {
    if (!TYPES.includes(type)) return false;

    const library = db.library[type];
    const index = library.findIndex((item) => key(item) === key(name));
    if (index === -1) return false;

    library.splice(index, 1);
    return true;
  }

  function clear(db) {
    const { general, specific, tags } = db.library;
    if (!general.length && !specific.length && !(tags || []).length) return false;
    db.library = { general: [], specific: [], tags: [] };
    return true;
  }

  // Nombres usados en el registro que no están en la biblioteca.
  function unsaved(db, type) {
    if (!TYPES.includes(type)) return [];
    const saved = new Set(db.library[type].map(key));
    return usage(db, type)
      .filter((item) => !saved.has(key(item.name)))
      .map((item) => item.name);
  }

  App.Library = {
    TYPES,
    usageAll,
    sorted,
    names,
    tagOptions,
    has,
    add,
    addMany,
    merge,
    keepTags,
    rename,
    remove,
    clear,
    unsaved,
  };
})(window);
