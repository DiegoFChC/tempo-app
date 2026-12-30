/* ==========================================================================
   Tempo — combinar lo que cambió aquí con lo que cambió en el servidor

   Se usa cuando el servidor rechaza un guardado porque otra pestaña guardó
   antes. Trabaja con el formato del archivo (versión 3) y tres copias:
   base (lo último en que los dos coincidían), local y remote.
   ========================================================================== */

// Texto igual para objetos iguales, sin importar el orden de los campos.
function stable(value) {
  return JSON.stringify(value ?? null, (key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item
  );
}

function same(a, b) {
  return stable(a) === stable(b);
}

// Si cambió en los dos lados, gana el cambio más reciente.
function pick(base, local, remote) {
  if (same(local, base)) return remote;
  if (same(remote, base)) return local;
  // Borrado en un lado y modificado en el otro: se conserva.
  if (!local || !remote) return local || remote;
  return Date.parse(remote.updatedAt) > Date.parse(local.updatedAt) ? remote : local;
}

function mergeList(base, local, remote, keepAll) {
  const index = (list) => new Map((list || []).map((item) => [item.id, item]));
  const [b, l, r] = [index(base), index(local), index(remote)];
  const result = [];

  for (const id of new Set([...r.keys(), ...l.keys()])) {
    const item = pick(b.get(id), l.get(id), r.get(id)) || (keepAll ? l.get(id) || r.get(id) : null);
    if (item) result.push(item);
  }
  return result;
}

function merge(base, local, remote) {
  const scalar = (a, b, c) => (same(b, a) ? c : b);

  return {
    ...remote,
    settings: scalar(base.settings, local.settings, remote.settings),
    // Temas y etiquetas no se borran aquí: el otro lado puede estar usándolos.
    // Los que nadie usa desaparecen solos al leer la base.
    themes: mergeList(base.themes, local.themes, remote.themes, true),
    tags: mergeList(base.tags, local.tags, remote.tags, true),
    records: mergeList(base.records, local.records, remote.records),
    recurring:
      local.recurring || remote.recurring
        ? mergeList(base.recurring, local.recurring, remote.recurring)
        : null,
    days: mergeList(base.days, local.days, remote.days),
    activeTimer: scalar(base.activeTimer, local.activeTimer, remote.activeTimer),
    updatedAt: new Date().toISOString(),
  };
}

export const Merge = { merge };
