// Tests for services/menu-typeahead.js (issue #256): type-to-select in
// the block context menu. Pure functions, loaded into a vm sandbox.
//
// Run with `just test-js`.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = path.join(
  __dirname,
  "..",
  "app",
  "knowledge",
  "static",
  "knowledge",
  "js",
  "services",
  "menu-typeahead.js"
);

function load() {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(SOURCE, "utf8"), sandbox, {
    filename: SOURCE,
  });
  return sandbox.window.menuTypeahead;
}

const { findMatch, normalizeLabel } = load();

const LABELS = [
  "indent",
  "outdent",
  "move up",
  "move down",
  "new block before",
  "new block after",
  "move to today's daily",
  "move to page…",
  "block info...",
  "history...",
  "delete",
];

test("a letter jumps to the first item starting with it", () => {
  assert.equal(findMatch(LABELS, "b", 0), 8);
  assert.equal(findMatch(LABELS, "d", 0), 10);
});

test("more letters narrow the match", () => {
  assert.equal(findMatch(LABELS, "mo", 2), 2);
  assert.equal(findMatch(LABELS, "move t", 2), 6);
  assert.equal(findMatch(LABELS, "move to p", 6), 7);
});

test("narrowing stays on the focused item while it still matches", () => {
  assert.equal(findMatch(LABELS, "move", 3), 3);
});

test("repeating a letter cycles through items starting with it", () => {
  assert.equal(findMatch(LABELS, "m", 0), 2);
  assert.equal(findMatch(LABELS, "mm", 2), 3);
  assert.equal(findMatch(LABELS, "mmm", 3), 6);
  assert.equal(findMatch(LABELS, "mmmmm", 7), 2);
});

test("a single letter after a pause cycles from the focused item", () => {
  assert.equal(findMatch(LABELS, "n", 4), 5);
  assert.equal(findMatch(LABELS, "n", 5), 4);
});

test("no match returns -1", () => {
  assert.equal(findMatch(LABELS, "z", 0), -1);
  assert.equal(findMatch(LABELS, "movez", 2), -1);
  assert.equal(findMatch([], "a", -1), -1);
  assert.equal(findMatch(LABELS, "", 0), -1);
});

test("works with nothing focused yet", () => {
  assert.equal(findMatch(LABELS, "i", -1), 0);
  assert.equal(findMatch(LABELS, "hi", -1), 9);
});

test("normalizeLabel trims, collapses whitespace, lowercases", () => {
  assert.equal(normalizeLabel("  Move\n   Up "), "move up");
  assert.equal(normalizeLabel(null), "");
});
