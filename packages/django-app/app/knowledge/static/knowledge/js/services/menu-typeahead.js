// Type-to-select for keyboard-driven menus (issue #256). Pure, so the
// block context menu can keep its own buffer/timer state and just ask
// "which item should this query land on?".
(function () {
  function normalizeLabel(text) {
    return String(text || "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  // labels: normalized item labels in menu order.
  // query: everything typed since the buffer last reset.
  // currentIndex: the item focused right now (-1 for none).
  // Returns the index to focus, or -1 when nothing matches.
  function findMatch(labels, query, currentIndex) {
    const q = String(query || "").toLowerCase();
    const n = labels.length;
    if (!q || !n) return -1;
    const start = typeof currentIndex === "number" ? currentIndex : -1;

    // A single letter, or the same letter pressed repeatedly with no
    // label actually starting that way, cycles through the items that
    // start with it, beginning after the focused one.
    const repeated = [...q].every((c) => c === q[0]);
    if (q.length === 1 || (repeated && !labels.some((l) => l.startsWith(q)))) {
      for (let i = 1; i <= n; i++) {
        const idx = (((start + i) % n) + n) % n;
        if (labels[idx].startsWith(q[0])) return idx;
      }
      return -1;
    }

    // Narrowing: stay put if the focused item still matches, so typing
    // more letters never jumps away from what's already highlighted.
    if (start >= 0 && start < n && labels[start].startsWith(q)) return start;
    return labels.findIndex((l) => l.startsWith(q));
  }

  window.menuTypeahead = { normalizeLabel, findMatch, RESET_MS: 1000 };
})();
