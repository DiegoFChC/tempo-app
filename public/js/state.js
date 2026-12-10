/* ==========================================================================
   Tempo — estado, acciones y selectores
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;
  const Store = App.Storage;

  const GROUP_PREF_KEY = "tempo.groupSameDay";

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
    expandedGroups: new Set(),
    lastSavedAt: null,
    storageAvailable: true,
  };

  const subscribers = new Set();

  let saveSeq = 0;

  async function init() {
    state.storageAvailable = true;
    state.db = await Store.load();
    state.storageAvailable = Store.isAvailable();
    state.lastSavedAt = state.db.updatedAt ? new Date(state.db.updatedAt) : null;
  }

  async function reload() {
    const db = await Store.load();
    state.db = db;
    state.storageAvailable = Store.isAvailable();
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
    const thisSave = ++saveSeq;
    const snapshot = JSON.parse(JSON.stringify(state.db));
    emit();

    const result = await Store.save(snapshot);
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
      for (const entry of state.db.entries) {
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
          entriesUpdated += 1;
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

      for (const entry of state.db.entries) {
        if (themeKey(entry[field]) === fromKey) {
          entry[field] = to;
          entry.updatedAt = new Date().toISOString();
          entriesUpdated += 1;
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

  function addEntry(payload) {
    const now = new Date().toISOString();
    const entry = Store.normalizeEntry({
      ...payload,
      id: U.uid(),
      createdAt: now,
      updatedAt: now,
    });

    if (!entry) return null;

    state.db.entries.push(entry);
    commit();
    return entry;
  }

  function updateEntry(id, payload) {
    const index = state.db.entries.findIndex((entry) => entry.id === id);
    if (index === -1) return null;

    const previous = state.db.entries[index];
    const updated = Store.normalizeEntry({
      ...previous,
      ...payload,
      id: previous.id,
      createdAt: previous.createdAt,
      updatedAt: new Date().toISOString(),
    });

    if (!updated) return null;

    state.db.entries[index] = updated;
    commit();
    return updated;
  }

  function deleteEntry(id) {
    const index = state.db.entries.findIndex((entry) => entry.id === id);
    if (index === -1) return false;

    state.db.entries.splice(index, 1);
    commit();
    return true;
  }

  function clearEntries() {
    state.db.entries = [];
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

  function importDB(incoming) {
    const map = new Map(state.db.entries.map((entry) => [entry.id, entry]));
    let added = 0;
    let updated = 0;
    let themesAdded = 0;

    for (const entry of incoming.entries) {
      const existing = map.get(entry.id);

      if (!existing) {
        map.set(entry.id, entry);
        added += 1;
      } else if (Date.parse(entry.updatedAt) > Date.parse(existing.updatedAt)) {
        map.set(entry.id, entry);
        updated += 1;
      }
    }

    state.db.entries = Array.from(map.values());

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

    commit();
    return { added, updated, total: incoming.entries.length, themesAdded };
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
    addEntry,
    updateEntry,
    deleteEntry,
    clearEntries,
    getActiveTimer,
    startTimer,
    stopTimer,
    cancelTimer,
    elapsedSeconds,
    importDB,
  };
})(window);
