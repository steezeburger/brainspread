// Keeps the cursor in the block being typed in when a popover or modal
// takes focus. Call capture() right before opening the surface and
// resume() when it closes: resume() asks Page.js (via the
// `resume-block-editing` event it already listens for) to re-enter
// editing on that block with the caret where it was, so the user never
// has to reach for the mouse to get back to what they were writing.
(function () {
  window.blockFocus = {
    capture() {
      const active = document.activeElement;
      if (!active || active.tagName !== "TEXTAREA") return null;
      const uuid = active
        .closest("[data-block-uuid]")
        ?.getAttribute("data-block-uuid");
      if (!uuid) return null;
      return {
        uuid,
        selectionStart: active.selectionStart,
        selectionEnd: active.selectionEnd,
      };
    },

    resume(snapshot) {
      if (!snapshot) return;
      document.dispatchEvent(
        new CustomEvent("resume-block-editing", { detail: snapshot })
      );
    },
  };
})();
