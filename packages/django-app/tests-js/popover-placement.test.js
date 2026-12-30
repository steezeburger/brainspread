// Tests for services/popover-placement.js (issue #257): the placement
// math behind BlockComponent's hashtag and {{token}} autocomplete
// popovers. Both functions are pure, so the file loads into a vm
// sandbox with a stub window.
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
  "popover-placement.js"
);

function load() {
  const sandbox = { window: {} };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(SOURCE, "utf8"), sandbox, {
    filename: SOURCE,
  });
  return sandbox.window.brainspreadPopoverPlacement;
}

const { placeAnchoredPopover, visibleViewportBounds } = load();

const base = {
  viewportTop: 0,
  viewportBottom: 800,
  maxHeight: 240,
  gap: 2,
  margin: 8,
};

test("stays below when the popover fits under the anchor", () => {
  const r = placeAnchoredPopover({
    ...base,
    anchorTop: 100,
    anchorBottom: 130,
    popoverHeight: 200,
  });
  assert.equal(r.placement, "below");
  assert.equal(r.maxHeight, 240);
});

test("flips above when there isn't room below the anchor", () => {
  const r = placeAnchoredPopover({
    ...base,
    anchorTop: 740,
    anchorBottom: 770,
    popoverHeight: 200,
  });
  assert.equal(r.placement, "above");
  assert.equal(r.maxHeight, 240);
});

test("caps max-height at the room on the chosen side", () => {
  const r = placeAnchoredPopover({
    ...base,
    viewportBottom: 400,
    anchorTop: 250,
    anchorBottom: 280,
    popoverHeight: 300,
  });
  assert.equal(r.placement, "above");
  assert.equal(r.maxHeight, 240);

  const tight = placeAnchoredPopover({
    ...base,
    viewportBottom: 300,
    anchorTop: 150,
    anchorBottom: 180,
    popoverHeight: 300,
  });
  assert.equal(tight.placement, "above");
  assert.equal(tight.maxHeight, 140);
});

test("stays below and shrinks when below has more room than above", () => {
  const r = placeAnchoredPopover({
    ...base,
    viewportBottom: 300,
    anchorTop: 40,
    anchorBottom: 70,
    popoverHeight: 300,
  });
  assert.equal(r.placement, "below");
  assert.equal(r.maxHeight, 220);
});

test("uses a short popover's own height to decide, not the cap", () => {
  const r = placeAnchoredPopover({
    ...base,
    anchorTop: 600,
    anchorBottom: 630,
    popoverHeight: 66,
  });
  assert.equal(r.placement, "below");
});

test("respects a visual viewport offset (mobile keyboard / pinch zoom)", () => {
  const r = placeAnchoredPopover({
    ...base,
    viewportTop: 300,
    viewportBottom: 700,
    anchorTop: 640,
    anchorBottom: 670,
    popoverHeight: 200,
  });
  assert.equal(r.placement, "above");
  assert.equal(r.maxHeight, 240);
});

test("never returns a negative max-height", () => {
  const r = placeAnchoredPopover({
    ...base,
    viewportBottom: 20,
    anchorTop: 0,
    anchorBottom: 20,
    popoverHeight: 100,
  });
  assert.equal(r.maxHeight, 0);
});

test("visibleViewportBounds reads the visual viewport when present", () => {
  const bounds = visibleViewportBounds({
    innerHeight: 800,
    visualViewport: { offsetTop: 50, height: 420 },
  });
  assert.equal(bounds.top, 50);
  assert.equal(bounds.bottom, 470);
});

test("visibleViewportBounds falls back to innerHeight", () => {
  const bounds = visibleViewportBounds({ innerHeight: 800 });
  assert.equal(bounds.top, 0);
  assert.equal(bounds.bottom, 800);
});
