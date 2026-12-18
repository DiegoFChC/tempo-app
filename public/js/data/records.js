/* ==========================================================================
   Tempo — registros: entradas fijas, bloques ajustables y vista previa al guardar
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const C = App.Schedule;
  const Store = App.Storage;

  function getEntry(db, id) {
    return db.entries.find((entry) => entry.id === id) || null;
  }

  function getBlock(db, id) {
    return db.blocks.find((block) => block.id === id) || null;
  }

  // Lo que el usuario edita: el bloque completo si la entrada es una de sus partes.
  function getItem(db, id) {
    const entry = getEntry(db, id);
    const block = getBlock(db, entry && entry.blockId ? entry.blockId : id);
    if (block) return { ...block, flexible: true };
    if (!entry) return null;
    return { ...entry, end: U.endTime(entry.start, entry.durationSec), flexible: false };
  }

  // Base con los elementos aplicados (entradas fijas o bloques), sin tocar la original.
  function apply(db, items, replaceId) {
    const now = new Date().toISOString();
    const previous = replaceId ? getItem(db, replaceId) : null;
    const keep = (item) => !previous || item.id !== previous.id;
    const entries = db.entries.filter((entry) => entry.blockId || keep(entry));
    const blocks = db.blocks.filter(keep);
    const ids = new Set();

    for (const item of items) {
      const base = {
        ...item,
        id: previous ? previous.id : U.uid(),
        createdAt: previous ? previous.createdAt : now,
        updatedAt: now,
        blockId: undefined,
      };
      const record = item.flexible ? Store.normalizeBlock(base) : Store.normalizeEntry(base);
      if (!record) return null;
      (item.flexible ? blocks : entries).push(record);
      ids.add(record.id);
    }

    // Las partes del bloque reemplazado no deben sobrevivir como entradas sueltas.
    const live = entries.filter((entry) => !(previous && entry.blockId === previous.id));
    return { entries: C.rebuild(live, blocks), blocks, ids };
  }

  function belongsTo(entry, ids) {
    return ids.has(entry.blockId || entry.id);
  }

  // Resultado de guardar, para la vista previa: partes nuevas, cruces y bloques que cambian.
  function simulate(db, items, replaceId) {
    const next = apply(db, items, replaceId);
    if (!next) return null;

    const signature = (entries, id) =>
      entries
        .filter((entry) => entry.blockId === id)
        .map((entry) => `${entry.start}/${entry.durationSec}`)
        .join();

    return {
      ...next,
      own: next.entries.filter((entry) => belongsTo(entry, next.ids)),
      conflicts: C.conflicts(next.entries).filter((pair) =>
        pair.some((entry) => belongsTo(entry, next.ids))
      ),
      adjusted: next.blocks.filter(
        (block) =>
          !next.ids.has(block.id) &&
          signature(next.entries, block.id) !== signature(db.entries, block.id)
      ),
    };
  }

  App.Records = { getEntry, getBlock, getItem, apply, simulate };
})(window);
