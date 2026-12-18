/* ==========================================================================
   Tempo — consultas sobre los registros: filtros, grupos por día y totales
   ========================================================================== */

(function (global) {
  "use strict";

  const App = global.Tempo;
  const U = App.Utils;

  function sortEntries(a, b) {
    return (
      b.date.localeCompare(a.date) ||
      b.start.localeCompare(a.start) ||
      b.createdAt.localeCompare(a.createdAt)
    );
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

  function filtered(db, filters) {
    const { query, general, range } = filters;
    const needle = query.trim().toLowerCase();
    const from = rangeStart(range);

    return db.entries
      .filter((entry) => {
        if (from && entry.date < from) return false;
        if (general !== "all" && U.textKey(entry.generalTheme) !== U.textKey(general)) {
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
      ? entry.tags.map((tag) => U.textKey(tag)).filter(Boolean).sort().join("|")
      : "";

    return [
      U.textKey(entry.generalTheme),
      U.textKey(entry.specificTheme),
      String(entry.description || "").trim().toLocaleLowerCase("es"),
      tags,
    ].join("::");
  }

  function group(entries, options) {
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

  function today(db) {
    const today = U.todayISO();
    return db.entries.filter((entry) => entry.date === today);
  }

  function weekTotal(db) {
    const from = U.startOfWeekISO();
    const today = U.todayISO();

    return U.sumDurations(
      db.entries.filter((entry) => entry.date >= from && entry.date <= today)
    );
  }

  function averagePerDay(db) {
    const days = new Map();

    for (const entry of db.entries) {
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

  App.Queries = {
    sortEntries,
    rangeStart,
    rangeLabel,
    filtered,
    group,
    today,
    weekTotal,
    averagePerDay,
    themeBreakdown,
  };
})(window);
