// Placement math for popovers anchored to an element (issue #257), kept
// free of DOM access so it can be unit tested.
//
// Coordinates are in getBoundingClientRect space (the layout viewport).
// On mobile the soft keyboard shrinks the *visual* viewport without
// touching window.innerHeight, so the visible band is read from
// window.visualViewport when the browser has it.

function visibleViewportBounds(win) {
  const vv = win.visualViewport;
  if (vv) {
    return { top: vv.offsetTop, bottom: vv.offsetTop + vv.height };
  }
  return { top: 0, bottom: win.innerHeight };
}

// Prefer below the anchor; flip above only when the popover doesn't fit
// below and there's more room above. maxHeight caps the popover to the
// room on the chosen side so it never runs off the visible viewport.
function placeAnchoredPopover({
  anchorTop,
  anchorBottom,
  popoverHeight,
  viewportTop,
  viewportBottom,
  maxHeight,
  gap = 2,
  margin = 8,
}) {
  const spaceBelow = viewportBottom - anchorBottom - gap - margin;
  const spaceAbove = anchorTop - viewportTop - gap - margin;
  const wanted = Math.min(popoverHeight, maxHeight);
  const placement =
    wanted <= spaceBelow || spaceBelow >= spaceAbove ? "below" : "above";
  const room = placement === "below" ? spaceBelow : spaceAbove;
  return {
    placement,
    maxHeight: Math.max(0, Math.floor(Math.min(maxHeight, room))),
  };
}

window.brainspreadPopoverPlacement = {
  visibleViewportBounds,
  placeAnchoredPopover,
};
