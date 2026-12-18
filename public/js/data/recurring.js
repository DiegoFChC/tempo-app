/* ==========================================================================
   Tempo — tareas repetidas (dailies, reuniones con cliente…)
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const C = App.Schedule;
  const Store = App.Storage;
  const Q = App.Queries;

  // Reuniones que se repiten: se reconocen por la descripción o las etiquetas.
  const RECURRING = [
    { label: "Cliente", matches: (entry) => /reuni[oó]n.*\bcliente/i.test(entry.description) },
    { label: "Daily", matches: (entry) => /daily/i.test([entry.description, ...entry.tags].join(" ")) },
  ];

  // Última reunión de cada tipo y tema, para repetirla con un clic.
  function suggestions(db) {
    const found = new Map();

    for (const entry of db.entries.filter(C.isFixed).sort(Q.sortEntries)) {
      const type = RECURRING.find((item) => item.matches(entry));
      if (!type) continue;
      const key = `${type.label}::${U.textKey(entry.generalTheme)}::${U.textKey(entry.specificTheme)}`;
      if (!found.has(key)) found.set(key, { label: type.label, entry });
    }

    return Array.from(found.values())
      .sort((a, b) => a.entry.start.localeCompare(b.entry.start))
      .slice(0, 6);
  }

  // Mientras no se configuren, se proponen las reuniones que ya se repiten en el registro.
  function list(db) {
    const items =
      db.recurring ||
      suggestions(db)
        .map(({ label, entry }) =>
          Store.normalizeRecurring({
            ...entry,
            name: `${label} ${entry.generalTheme}`,
            end: U.endTime(entry.start, entry.durationSec),
          })
        )
        .filter(Boolean);
    return items.slice().sort((a, b) => a.start.localeCompare(b.start));
  }

  // Crea una tarea repetida o, con id, modifica la existente. Devuelve la tarea o null.
  function save(db, data, id) {
    const items = list(db);
    const index = items.findIndex((item) => item.id === id);
    const now = new Date().toISOString();
    const item = Store.normalizeRecurring({
      ...data,
      id: index < 0 ? U.uid() : id,
      createdAt: index < 0 ? now : items[index].createdAt,
      updatedAt: now,
    });
    if (!item) return null;

    if (index < 0) items.push(item);
    else items[index] = item;
    db.recurring = items;
    return item;
  }

  function remove(db, id) {
    const items = list(db);
    const next = items.filter((item) => item.id !== id);
    if (next.length === items.length) return false;
    db.recurring = next;
    return true;
  }

  App.Recurring = { suggestions, list, save, remove };
})(window);
