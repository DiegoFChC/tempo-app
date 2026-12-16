/* ==========================================================================
   Tempo — estado, acciones y selectores
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const Store = App.Storage;
  const C = App.Schedule;

  const GROUP_PREF_KEY = "tempo.groupSameDay";
  const GOAL_PREF_KEY = "tempo.goalHours";

  function loadGoalPref() {
    try {
      return Number(localStorage.getItem(GOAL_PREF_KEY)) || 8;
    } catch {
      return 8;
    }
  }

  function loadGroupPref() {
    try {
      return localStorage.getItem(GROUP_PREF_KEY) === "1";
    } catch {
      return false;
    }
  }

  const state = {
    db: Store.emptyDB(),
    filters: {
      query: "",
      general: "all",
      range: "today",
    },
    groupSameDay: loadGroupPref(),
    goalHours: loadGoalPref(),
    expandedGroups: new Set(),
    lastSavedAt: null,
    storageAvailable: true,
  };

  const subscribers = new Set();

  let saveSeq = 0;
  let pendingSaves = 0;
  let loaded = false;
  let undoPoint = null;

  async function init() {
    state.storageAvailable = true;
    state.db = await Store.load();
    state.storageAvailable = Store.isAvailable();
    loaded = state.storageAvailable;
    state.lastSavedAt = state.db.updatedAt ? new Date(state.db.updatedAt) : null;
  }

  async function reload() {
    const seq = saveSeq;
    if (pendingSaves) return;
    const db = await Store.load();
    // Si se guardó algo mientras tanto, esta respuesta ya es vieja.
    if (seq !== saveSeq) return;

    state.storageAvailable = Store.isAvailable();
    if (!state.storageAvailable) {
      // Sin servidor, load() devuelve una base vacía: no debe reemplazar los datos.
      emit();
      return;
    }

    loaded = true;
    state.db = db;
    state.lastSavedAt = state.db.updatedAt ? new Date(state.db.updatedAt) : null;
    emit();
  }

  function subscribe(fn) {
    subscribers.add(fn);
    return () => subscribers.delete(fn);
  }

  function emit() {
    for (const fn of subscribers) {
      fn(state);
    }
  }

  async function commit() {
    state.db.updatedAt = new Date().toISOString();
    state.db.entries = C.rebuild(state.db.entries, state.db.blocks);
    const thisSave = ++saveSeq;
    const snapshot = JSON.parse(JSON.stringify(state.db));
    emit();

    // Si nunca se pudo leer el servidor, guardar borraría lo que hay en él.
    pendingSaves += 1;
    const result = loaded ? await Store.save(snapshot) : { ok: false, reason: "not-loaded" };
    pendingSaves -= 1;
    if (thisSave !== saveSeq) return result;

    state.storageAvailable = Store.isAvailable();
    if (result.ok) {
      state.lastSavedAt = new Date();
    } else {
      global.dispatchEvent(new CustomEvent("tempo:storage-error", { detail: result }));
    }

    emit();
    return result;
  }

  function getState() {
    return state;
  }

  function rangeStart(range) {
    const today = U.todayISO();
    if (range === "7d") return U.addDays(today, -6);
    if (range === "30d") return U.addDays(today, -29);
    if (range === "today") return today;
    return null;
  }

  function rangeLabel(range) {
    switch (range) {
      case "today":
        return "Hoy";
      case "7d":
        return "7 días";
      case "30d":
        return "30 días";
      default:
        return "Todo";
    }
  }

  function sortEntries(a, b) {
    return (
      b.date.localeCompare(a.date) ||
      b.start.localeCompare(a.start) ||
      b.createdAt.localeCompare(a.createdAt)
    );
  }

  function setGroupSameDay(enabled) {
    state.groupSameDay = Boolean(enabled);

    try {
      localStorage.setItem(GROUP_PREF_KEY, state.groupSameDay ? "1" : "0");
    } catch {
      // La preferencia es solo visual; si no hay localStorage, sigue funcionando.
    }

    emit();
    return state.groupSameDay;
  }

  function toggleGroupExpansion(key) {
    if (!key) return false;

    if (state.expandedGroups.has(key)) {
      state.expandedGroups.delete(key);
    } else {
      state.expandedGroups.add(key);
    }

    emit();
    return state.expandedGroups.has(key);
  }

  function isGroupExpanded(key) {
    return state.expandedGroups.has(key);
  }

  function filteredEntries() {
    const { query, general, range } = state.filters;
    const needle = query.trim().toLowerCase();
    const from = rangeStart(range);

    return state.db.entries
      .filter((entry) => {
        if (from && entry.date < from) return false;
        if (general !== "all" && themeKey(entry.generalTheme) !== themeKey(general)) {
          return false;
        }

        if (needle) {
          const haystack = [
            entry.generalTheme,
            entry.specificTheme,
            entry.description,
            ...(Array.isArray(entry.tags) ? entry.tags : []),
          ]
            .join(" ")
            .toLowerCase();
          if (!haystack.includes(needle)) return false;
        }

        return true;
      })
      .sort(sortEntries);
  }

  function entryGroupKey(entry) {
    const tags = Array.isArray(entry.tags)
      ? entry.tags.map((tag) => themeKey(tag)).filter(Boolean).sort().join("|")
      : "";

    return [
      themeKey(entry.generalTheme),
      themeKey(entry.specificTheme),
      String(entry.description || "").trim().toLocaleLowerCase("es"),
      tags,
    ].join("::");
  }

  function groupEntries(entries, options) {
    const groupSame = Boolean(options && options.groupSameDay);
    const groups = new Map();

    for (const entry of entries) {
      if (!groups.has(entry.date)) groups.set(entry.date, []);
      groups.get(entry.date).push(entry);
    }

    return Array.from(groups, ([date, items]) => {
      const sorted = items.sort(sortEntries);

      let displayEntries = sorted;
      let groupedCount = 0;

      if (groupSame) {
        const byKey = new Map();

        for (const entry of sorted) {
          const key = entryGroupKey(entry);
          const current = byKey.get(key);

          if (!current) {
            byKey.set(key, {
              ...entry,
              _grouped: true,
              _groupKey: `${date}::${key}`,
              _count: 1,
              _ids: [entry.id],
              _items: [entry],
              _latestStart: entry.start,
              _earliestStart: entry.start,
            });
            continue;
          }

          current.durationSec += entry.durationSec;
          current._count += 1;
          current._ids.push(entry.id);
          current._items.push(entry);
          if (entry.start < current._earliestStart) current._earliestStart = entry.start;
          if (entry.start > current._latestStart) current._latestStart = entry.start;
          // keep the most recent entry as representative (sorted desc already)
        }

        displayEntries = Array.from(byKey.values()).sort(sortEntries);
        groupedCount = sorted.length - displayEntries.length;
      }

      return {
        date,
        entries: displayEntries,
        total: U.sumDurations(sorted),
        rawCount: sorted.length,
        groupedCount,
      };
    });
  }

  function todayEntries() {
    const today = U.todayISO();
    return state.db.entries.filter((entry) => entry.date === today);
  }

  function weekTotal() {
    const from = U.startOfWeekISO();
    const today = U.todayISO();

    return U.sumDurations(
      state.db.entries.filter((entry) => entry.date >= from && entry.date <= today)
    );
  }

  function averagePerDay() {
    const days = new Map();

    for (const entry of state.db.entries) {
      days.set(entry.date, (days.get(entry.date) || 0) + entry.durationSec);
    }

    if (!days.size) return 0;

    let total = 0;
    for (const value of days.values()) total += value;
    return Math.round(total / days.size);
  }

  function themeBreakdown(entries) {
    const map = new Map();

    for (const entry of entries) {
      const name = entry.generalTheme || "Sin tema";
      const current = map.get(name) || { name, total: 0, count: 0 };
      current.total += entry.durationSec;
      current.count += 1;
      map.set(name, current);
    }

    const total = U.sumDurations(entries);
    const items = Array.from(map.values());

    for (const item of items) {
      item.pct = total > 0 ? (item.total / total) * 100 : 0;
      item.hue = item.name === "Sin tema" ? 225 : U.hueFromString(item.name);
    }

    return items.sort((a, b) => b.total - a.total);
  }

  const THEME_TYPES = ["general", "specific", "tags"];

  function themeKey(name) {
    return String(name || "").trim().toLocaleLowerCase("es");
  }

  function cleanThemeName(name) {
    return String(name || "").trim().slice(0, 80);
  }

  function usageFor(type) {
    const map = new Map();

    for (const entry of state.db.entries) {
      const names = type === "tags"
        ? (Array.isArray(entry.tags) ? entry.tags : [])
        : [type === "general" ? entry.generalTheme : entry.specificTheme];

      for (const rawName of names) {
        const name = cleanThemeName(rawName);
        if (!name) continue;
        const key = themeKey(name);
        const current = map.get(key) || { name, count: 0 };
        current.count += 1;
        map.set(key, current);
      }
    }

    return Array.from(map.values());
  }

  function getThemeUsage() {
    return {
      general: usageFor("general"),
      specific: usageFor("specific"),
      tags: usageFor("tags"),
    };
  }

  // Etiquetas con su uso y último día: las de la biblioteca o, con all, también las usadas.
  function tagOptions(all) {
    const usage = new Map();
    for (const entry of state.db.entries) {
      for (const tag of entry.tags || []) {
        const key = themeKey(tag);
        const item = usage.get(key) || { count: 0, last: "" };
        item.count += 1;
        if (entry.date > item.last) item.last = entry.date;
        usage.set(key, item);
      }
    }

    const collator = new Intl.Collator("es");
    return (all ? getThemeNames().tags : getLibrary().tags)
      .map((name) => ({ name, count: 0, last: "", ...usage.get(themeKey(name)) }))
      .sort((a, b) => b.count - a.count || collator.compare(a.name, b.name));
  }

  function getLibrary() {
    if (!Array.isArray(state.db.library.tags)) state.db.library.tags = [];
    return state.db.library;
  }

  function libraryHas(type, name) {
    if (!THEME_TYPES.includes(type)) return false;
    const key = themeKey(name);
    return state.db.library[type].some((item) => themeKey(item) === key);
  }

  function addTheme(type, name) {
    if (!THEME_TYPES.includes(type)) return { added: false };

    const clean = cleanThemeName(name);
    if (!clean) return { added: false };

    const library = state.db.library[type];

    if (library.some((item) => themeKey(item) === themeKey(clean))) {
      return { added: false, name: clean, exists: true };
    }

    if (library.length >= Store.MAX_THEMES) {
      return { added: false, name: clean, limited: true };
    }

    library.push(clean);
    commit();
    return { added: true, name: clean };
  }

  // Las etiquetas nuevas de un registro se guardan solas en la biblioteca.
  function keepTags(records) {
    const library = getLibrary().tags;
    const seen = new Set(library.map(themeKey));

    for (const name of records.flatMap((record) => record.tags || [])) {
      const clean = cleanThemeName(name);
      const key = themeKey(clean);
      if (!clean || seen.has(key) || library.length >= Store.MAX_THEMES) continue;
      seen.add(key);
      library.push(clean);
    }
  }

  function addThemes(type, names) {
    if (!THEME_TYPES.includes(type)) return { added: 0, skipped: 0, limited: 0 };

    const library = state.db.library[type];
    const seen = new Set(library.map(themeKey));
    let added = 0;
    let skipped = 0;
    let limited = 0;

    for (const name of Array.isArray(names) ? names : []) {
      const clean = cleanThemeName(name);
      if (!clean) continue;

      const key = themeKey(clean);

      if (seen.has(key)) {
        skipped += 1;
        continue;
      }

      if (library.length >= Store.MAX_THEMES) {
        limited += 1;
        continue;
      }

      seen.add(key);
      library.push(clean);
      added += 1;
    }

    if (added) commit();
    return { added, skipped, limited };
  }

  function renameTheme(type, oldName, newName) {
    if (!THEME_TYPES.includes(type)) return { renamed: false };

    const from = cleanThemeName(oldName);
    const to = cleanThemeName(newName);

    if (!from || !to) return { renamed: false, invalid: true };

    const library = state.db.library[type];
    const fromKey = themeKey(from);
    const index = library.findIndex((item) => themeKey(item) === fromKey);

    if (index === -1) return { renamed: false, missing: true };

    const toKey = themeKey(to);

    if (library.some((item, itemIndex) => itemIndex !== index && themeKey(item) === toKey)) {
      return { renamed: false, exists: true, name: to };
    }

    if (library[index] === to) {
      return { renamed: false, unchanged: true, name: to };
    }

    library[index] = to;

    let entriesUpdated = 0;

    if (type === "tags") {
      for (const entry of state.db.entries.concat(state.db.blocks, state.db.recurring || [])) {
        if (!Array.isArray(entry.tags)) continue;
        let changed = false;
        const seen = new Set();
        const next = [];
        for (const tag of entry.tags) {
          const value = themeKey(tag) === fromKey ? to : cleanThemeName(tag);
          const key = themeKey(value);
          if (!key || seen.has(key)) continue;
          seen.add(key);
          next.push(value);
          if (themeKey(tag) === fromKey) changed = true;
        }
        if (changed) {
          entry.tags = next;
          entry.updatedAt = new Date().toISOString();
          if (entry.date && !entry.lunch) entriesUpdated += 1;
        }
      }
      if (state.db.activeTimer && Array.isArray(state.db.activeTimer.tags)) {
        let changed = false;
        const seen = new Set();
        const next = [];
        for (const tag of state.db.activeTimer.tags) {
          const value = themeKey(tag) === fromKey ? to : cleanThemeName(tag);
          const key = themeKey(value);
          if (!key || seen.has(key)) continue;
          seen.add(key); next.push(value);
          if (themeKey(tag) === fromKey) changed = true;
        }
        if (changed) state.db.activeTimer.tags = next;
      }
    } else {
      const field = type === "general" ? "generalTheme" : "specificTheme";

      for (const entry of state.db.entries.concat(state.db.blocks, state.db.recurring || [])) {
        if (themeKey(entry[field]) === fromKey) {
          entry[field] = to;
          entry.updatedAt = new Date().toISOString();
          if (entry.date && !entry.lunch) entriesUpdated += 1;
        }
      }

      if (state.db.activeTimer && themeKey(state.db.activeTimer[field]) === fromKey) {
        state.db.activeTimer[field] = to;
      }

      if (type === "general" && themeKey(state.filters.general) === fromKey) {
        state.filters.general = to;
      }
    }

    commit();
    return { renamed: true, name: to, entriesUpdated };
  }

  function removeTheme(type, name) {
    if (!THEME_TYPES.includes(type)) return false;

    const key = themeKey(name);
    const library = state.db.library[type];
    const index = library.findIndex((item) => themeKey(item) === key);
    if (index === -1) return false;

    library.splice(index, 1);
    commit();
    return true;
  }

  function clearLibrary() {
    const { general, specific, tags } = state.db.library;
    if (!general.length && !specific.length && !(tags || []).length) return false;

    state.db.library = { general: [], specific: [], tags: [] };
    commit();
    return true;
  }

  function usedThemesNotSaved(type) {
    if (!THEME_TYPES.includes(type)) return [];

    const saved = new Set(state.db.library[type].map(themeKey));

    return usageFor(type)
      .filter((item) => !saved.has(themeKey(item.name)))
      .map((item) => item.name);
  }

  function getThemeNames() {
    const general = new Map();
    const specific = new Map();
    const tags = new Map();

    function add(map, name) {
      const clean = cleanThemeName(name);
      if (!clean) return;

      const key = themeKey(clean);
      if (!map.has(key)) map.set(key, clean);
    }

    state.db.library.general.forEach((name) => add(general, name));
    state.db.library.specific.forEach((name) => add(specific, name));
    (state.db.library.tags || []).forEach((name) => add(tags, name));

    for (const entry of state.db.entries) {
      add(general, entry.generalTheme);
      add(specific, entry.specificTheme);
      for (const tag of entry.tags || []) add(tags, tag);
    }

    if (state.db.activeTimer) {
      add(general, state.db.activeTimer.generalTheme);
      add(specific, state.db.activeTimer.specificTheme);
      for (const tag of state.db.activeTimer.tags || []) add(tags, tag);
    }

    const collator = new Intl.Collator("es");

    return {
      general: Array.from(general.values()).sort(collator.compare),
      specific: Array.from(specific.values()).sort(collator.compare),
      tags: Array.from(tags.values()).sort(collator.compare),
    };
  }

  function ensureFiltersValid() {
    if (state.filters.general === "all") return;

    const target = themeKey(state.filters.general);
    const match = getThemeNames().general.find((name) => themeKey(name) === target);

    state.filters.general = match || "all";
  }

  function setFilter(patch) {
    let changed = false;

    for (const [key, value] of Object.entries(patch || {})) {
      if (state.filters[key] !== value) {
        state.filters[key] = value;
        changed = true;
      }
    }

    if (changed) emit();
  }

  function resetFilters() {
    state.filters.query = "";
    state.filters.general = "all";
    state.filters.range = "all";
    emit();
  }

  function getEntry(id) {
    return state.db.entries.find((entry) => entry.id === id) || null;
  }

  function getBlock(id) {
    return state.db.blocks.find((block) => block.id === id) || null;
  }

  // Lo que el usuario edita: el bloque completo si la entrada es una de sus partes.
  function getItem(id) {
    const entry = getEntry(id);
    const block = getBlock(entry && entry.blockId ? entry.blockId : id);
    if (block) return { ...block, flexible: true };
    if (!entry) return null;
    return { ...entry, end: U.endTime(entry.start, entry.durationSec), flexible: false };
  }

  // Aplica elementos (entradas fijas o bloques) sin tocar el estado.
  function applyItems(items, replaceId) {
    const now = new Date().toISOString();
    const previous = replaceId ? getItem(replaceId) : null;
    const keep = (item) => !previous || item.id !== previous.id;
    const entries = state.db.entries.filter((entry) => entry.blockId || keep(entry));
    const blocks = state.db.blocks.filter(keep);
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
  function simulate(items, replaceId) {
    const next = applyItems(items, replaceId);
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
          signature(next.entries, block.id) !== signature(state.db.entries, block.id)
      ),
    };
  }

  function replaceRecords(entries, blocks) {
    const before = { entries: state.db.entries, blocks: state.db.blocks };
    state.db.entries = entries;
    state.db.blocks = blocks;
    commit();
    undoPoint = { ...before, stamp: state.db.updatedAt };
  }

  // Guarda en una sola operación. Con replaceId, sustituye ese elemento.
  function saveItems(items, replaceId) {
    const result = simulate(items, replaceId);
    if (!result) return null;
    keepTags(result.own);
    replaceRecords(result.entries, result.blocks);
    return result;
  }

  function deleteItem(id) {
    const item = getItem(id);
    if (!item) return false;
    const next = applyItems([], id);
    replaceRecords(next.entries, next.blocks);
    return true;
  }

  // Solo deshace si nada cambió después (ni aquí ni en otra pestaña).
  function undo() {
    if (!undoPoint || undoPoint.stamp !== state.db.updatedAt) return false;
    state.db.entries = undoPoint.entries;
    state.db.blocks = undoPoint.blocks;
    undoPoint = null;
    commit();
    return true;
  }

  // Reuniones que se repiten: se reconocen por la descripción o las etiquetas.
  const RECURRING = [
    { label: "Cliente", matches: (entry) => /reuni[oó]n.*\bcliente/i.test(entry.description) },
    { label: "Daily", matches: (entry) => /daily/i.test([entry.description, ...entry.tags].join(" ")) },
  ];

  // Última reunión de cada tipo y tema, para repetirla con un clic.
  function quickMeetings() {
    const found = new Map();

    for (const entry of state.db.entries.filter(C.isFixed).sort(sortEntries)) {
      const type = RECURRING.find((item) => item.matches(entry));
      if (!type) continue;
      const key = `${type.label}::${themeKey(entry.generalTheme)}::${themeKey(entry.specificTheme)}`;
      if (!found.has(key)) found.set(key, { label: type.label, entry });
    }

    return Array.from(found.values())
      .sort((a, b) => a.entry.start.localeCompare(b.entry.start))
      .slice(0, 6);
  }

  function setDailyGoal(hours) {
    const value = Number(hours);
    if (!Number.isFinite(value) || value <= 0 || value > 24) return false;
    state.goalHours = value;
    try {
      localStorage.setItem(GOAL_PREF_KEY, String(value));
    } catch {
      // Sin localStorage, la meta dura lo que la sesión.
    }
    emit();
    return true;
  }

  // Mientras no se configuren, se proponen las reuniones que ya se repiten en el registro.
  function getRecurring() {
    const list =
      state.db.recurring ||
      quickMeetings()
        .map(({ label, entry }) =>
          Store.normalizeRecurring({
            ...entry,
            name: `${label} ${entry.generalTheme}`,
            end: U.endTime(entry.start, entry.durationSec),
          })
        )
        .filter(Boolean);
    return list.slice().sort((a, b) => a.start.localeCompare(b.start));
  }

  // Crea una tarea repetida o, con id, modifica la existente.
  function saveRecurring(data, id) {
    const list = getRecurring();
    const index = list.findIndex((item) => item.id === id);
    const now = new Date().toISOString();
    const item = Store.normalizeRecurring({
      ...data,
      id: index < 0 ? U.uid() : id,
      createdAt: index < 0 ? now : list[index].createdAt,
      updatedAt: now,
    });
    if (!item) return null;

    if (index < 0) list.push(item);
    else list[index] = item;
    state.db.recurring = list;
    keepTags([item]);
    commit();
    return item;
  }

  function removeRecurring(id) {
    const list = getRecurring();
    const next = list.filter((item) => item.id !== id);
    if (next.length === list.length) return false;
    state.db.recurring = next;
    commit();
    return true;
  }

  function clearEntries() {
    // Las propuestas salen del registro: se guardan antes de borrarlo.
    const recurring = getRecurring();
    if (recurring.length) state.db.recurring = recurring;
    state.db.entries = [];
    state.db.blocks = [];
    state.db.activeTimer = null;
    commit();
  }

  function getActiveTimer() {
    return state.db.activeTimer;
  }

  function startTimer(payload) {
    if (state.db.activeTimer) return false;

    state.db.activeTimer = {
      startedAt: new Date().toISOString(),
      generalTheme: String(payload.generalTheme || "").trim().slice(0, 80),
      specificTheme: String(payload.specificTheme || "").trim().slice(0, 80),
      description: String(payload.description || "").trim().slice(0, 500),
      tags: Store.normalizeTags(payload.tags),
    };

    keepTags([state.db.activeTimer]);
    commit();
    return true;
  }

  function stopTimer() {
    const timer = state.db.activeTimer;
    if (!timer) return null;

    const started = new Date(timer.startedAt);
    const now = new Date();
    const durationSec = U.clamp(Math.round((now.getTime() - started.getTime()) / 1000), 1, 86400);
    const entry = Store.normalizeEntry({
      id: U.uid(),
      date: U.isoDate(started),
      start: `${U.pad2(started.getHours())}:${U.pad2(started.getMinutes())}`,
      durationSec,
      generalTheme: timer.generalTheme,
      specificTheme: timer.specificTheme,
      description: timer.description,
      tags: timer.tags,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });

    if (!entry) return null;

    state.db.entries.push(entry);
    state.db.activeTimer = null;
    commit();
    return entry;
  }

  function cancelTimer() {
    if (!state.db.activeTimer) return false;
    state.db.activeTimer = null;
    commit();
    return true;
  }

  function elapsedSeconds(timer) {
    if (!timer) return 0;
    const started = Date.parse(timer.startedAt);
    if (!Number.isFinite(started)) return 0;
    return Math.max(0, Math.floor((Date.now() - started) / 1000));
  }

  // Entradas fijas y bloques comparten ids: convertir uno en otro conserva el suyo.
  function records(db) {
    return db.entries.filter(C.isFixed).concat(db.blocks);
  }

  // Lo que se compara al importar, tal como se muestra.
  function describeRecord(record) {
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
    const keys = (tags) => tags.map(themeKey).sort().join("\n");
    return keys(a) === keys(b);
  }

  // Cruza el archivo con lo guardado, por id o por día y hora de inicio.
  function compareImport(incoming) {
    const current = records(state.db);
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

      const before = describeRecord(existing);
      const after = describeRecord(record);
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
  function resolveConflict(conflict, choice = {}) {
    const use = choice.use || conflict.newer;
    const chosen = conflict[use];
    if (!choice.joinTags || !conflict.tagsDiffer) return chosen;

    const tags = Store.normalizeTags(conflict.current.tags.concat(conflict.incoming.tags));
    return { ...chosen, tags, updatedAt: new Date().toISOString() };
  }

  // choices: Map de id del archivo a elección. Sin elección gana el más reciente.
  function importDB(incoming, choices = new Map()) {
    const { added, same, conflicts } = compareImport(incoming);
    const map = new Map(records(state.db).map((record) => [record.id, record]));
    const applied = added.slice();
    let updated = 0;
    let themesAdded = 0;

    for (const record of added) map.set(record.id, record);

    for (const conflict of conflicts) {
      const result = resolveConflict(conflict, choices.get(conflict.id));
      if (result === conflict.current) continue;
      map.delete(conflict.current.id);
      map.set(result.id, result);
      applied.push(result);
      updated += 1;
    }

    if (incoming.recurring) {
      const list = new Map((state.db.recurring || []).map((item) => [item.id, item]));
      for (const item of incoming.recurring) {
        const existing = list.get(item.id);
        if (!existing || Date.parse(item.updatedAt) > Date.parse(existing.updatedAt)) {
          list.set(item.id, item);
        }
      }
      state.db.recurring = Array.from(list.values());
    }

    const merged = Array.from(map.values());
    state.db.entries = merged.filter((record) => !record.lunch);
    state.db.blocks = merged.filter((record) => record.lunch);

    if (!state.db.activeTimer && incoming.activeTimer) {
      state.db.activeTimer = incoming.activeTimer;
    }

    const incomingLibrary = incoming.library || { general: [], specific: [] };

    for (const type of THEME_TYPES) {
      const library = state.db.library[type];
      const seen = new Set(library.map(themeKey));

      for (const name of incomingLibrary[type] || []) {
        const clean = cleanThemeName(name);
        if (!clean) continue;

        const key = themeKey(clean);
        if (seen.has(key) || library.length >= Store.MAX_THEMES) continue;

        seen.add(key);
        library.push(clean);
        themesAdded += 1;
      }
    }

    const savedTags = state.db.library.tags.length;
    keepTags(applied);
    themesAdded += state.db.library.tags.length - savedTags;

    commit();
    return { added: added.length, updated, same, total: incoming.entries.length, themesAdded };
  }

  App.State = {
    init,
    reload,
    subscribe,
    getState,
    rangeStart,
    rangeLabel,
    filteredEntries,
    groupEntries,
    todayEntries,
    weekTotal,
    averagePerDay,
    themeBreakdown,
    getThemeNames,
    getThemeUsage,
    getLibrary,
    tagOptions,
    libraryHas,
    addTheme,
    addThemes,
    renameTheme,
    removeTheme,
    clearLibrary,
    usedThemesNotSaved,
    ensureFiltersValid,
    setFilter,
    resetFilters,
    setGroupSameDay,
    toggleGroupExpansion,
    isGroupExpanded,
    getEntry,
    getItem,
    simulate,
    saveItems,
    deleteItem,
    undo,
    quickMeetings,
    getRecurring,
    saveRecurring,
    removeRecurring,
    setDailyGoal,
    clearEntries,
    getActiveTimer,
    startTimer,
    stopTimer,
    cancelTimer,
    elapsedSeconds,
    compareImport,
    resolveConflict,
    importDB,
  };
})(window);
