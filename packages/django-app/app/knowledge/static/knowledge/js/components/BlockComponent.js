// Static {{token}} vocabulary for the editor autocomplete (issue #140).
// Mirrors the backend resolver's TOKEN_VOCABULARY — no API call, same
// pattern as hashtag autocomplete but with a fixed list. `open` tokens
// take an argument, so insertion leaves the caret before the closing
// braces instead of completing the token.
const CONTENT_TOKEN_VOCABULARY = [
  { token: "today", hint: "today's date" },
  { token: "now", hint: "current date + time" },
  { token: "tomorrow", hint: "tomorrow's date" },
  { token: "yesterday", hint: "yesterday's date" },
  { token: "current_time", hint: "current time" },
  { token: "current_date", hint: "today's date" },
  { token: "page.title", hint: "this page's title" },
  { token: "page.slug", hint: "this page's slug" },
  { token: "page.date", hint: "this page's date" },
  { token: "page.url", hint: "this page's url" },
  { token: "page.uuid", hint: "this page's id" },
  { token: "user.email", hint: "your email" },
  { token: "user.timezone", hint: "your timezone" },
  { token: "uuid", hint: "fresh unique id" },
  { token: "cursor", hint: "resolves away (caret marker)" },
  { token: "input:", hint: "ask when template is applied", open: true },
  { token: "count:", hint: "frozen count of a query", open: true },
];

// The user's custom {{variables}} (issue #228), shared by every block
// editor: fetched on the first `{{`, dropped whenever settings edits them.
const customVariableCache = { entries: null, pending: null, generation: 0 };

function customVariableHint(expansion) {
  const flat = (expansion || "").replace(/\s+/g, " ").trim();
  return flat.length > 48 ? `${flat.slice(0, 47)}…` : flat;
}

function loadCustomVariableEntries() {
  if (customVariableCache.entries) {
    return Promise.resolve(customVariableCache.entries);
  }
  if (!customVariableCache.pending) {
    const generation = customVariableCache.generation;
    customVariableCache.pending = window.apiService
      .listCustomVariables()
      .then((result) => {
        const variables =
          (result && result.data && result.data.variables) || [];
        return variables.map((v) => ({
          token: v.name,
          hint: customVariableHint(v.expansion),
          custom: true,
        }));
      })
      .catch((error) => {
        console.error("custom variable load failed:", error);
        return [];
      })
      .then((entries) => {
        if (generation === customVariableCache.generation) {
          customVariableCache.entries = entries;
        }
        customVariableCache.pending = null;
        return entries;
      });
  }
  return customVariableCache.pending;
}

document.addEventListener("brainspread:custom-variables-changed", () => {
  customVariableCache.generation += 1;
  customVariableCache.entries = null;
  customVariableCache.pending = null;
});

const BlockComponent = {
  name: "BlockComponent",
  mixins: [window.brainspreadEmojiRenderMixin || {}],
  props: {
    block: {
      type: Object,
      required: true,
    },
    onBlockContentChange: {
      type: Function,
      required: true,
    },
    onBlockKeyDown: {
      type: Function,
      required: true,
    },
    startEditing: {
      type: Function,
      required: true,
    },
    stopEditing: {
      type: Function,
      required: true,
    },
    deleteBlock: {
      type: Function,
      required: true,
    },
    toggleBlockTodo: {
      type: Function,
      required: true,
    },
    setBlockProperties: {
      type: Function,
      default: () => () => {},
    },
    formatContentWithTags: {
      type: Function,
      required: true,
    },
    // Context-related props
    isBlockInContext: {
      type: Function,
      default: () => () => false,
    },
    isBlockSelected: {
      type: Function,
      default: () => () => false,
    },
    onBlockAddToContext: {
      type: Function,
      default: () => () => {},
    },
    onBlockRemoveFromContext: {
      type: Function,
      default: () => () => {},
    },
    // Block operations
    indentBlock: {
      type: Function,
      default: () => () => {},
    },
    outdentBlock: {
      type: Function,
      default: () => () => {},
    },
    createBlockAfter: {
      type: Function,
      default: () => () => {},
    },
    createBlockBefore: {
      type: Function,
      default: () => () => {},
    },
    moveBlockUp: {
      type: Function,
      default: () => () => {},
    },
    moveBlockDown: {
      type: Function,
      default: () => () => {},
    },
    moveBlockToToday: {
      type: Function,
      default: () => () => {},
    },
    runAutomation: {
      type: Function,
      default: () => () => {},
    },
    openMovePagePicker: {
      type: Function,
      default: () => () => {},
    },
    openMoveUnderPicker: {
      type: Function,
      default: () => () => {},
    },
    // Block drag-and-drop (issue #133 follow-up). Only the main page
    // tree passes real handlers + moveDraggable; linked-reference and
    // overdue lists render without drag affordances.
    moveDraggable: {
      type: Boolean,
      default: false,
    },
    moveDropTarget: {
      type: Object,
      default: null,
    },
    moveDrag: {
      type: Object,
      default: null,
    },
    onMoveDragStart: {
      type: Function,
      default: () => () => {},
    },
    onMoveDragOver: {
      type: Function,
      default: () => () => {},
    },
    onMoveDrop: {
      type: Function,
      default: () => () => {},
    },
    onMoveDragEnd: {
      type: Function,
      default: () => () => {},
    },
    onMoveTouchStart: {
      type: Function,
      default: () => () => {},
    },
    openBlockInfoModal: {
      type: Function,
      default: () => () => {},
    },
    openBlockHistoryModal: {
      type: Function,
      default: () => () => {},
    },
    onBlockPaste: {
      type: Function,
      default: () => () => {},
    },
    onBlockDrop: {
      type: Function,
      default: () => () => {},
    },
    onBlockAttachPick: {
      type: Function,
      default: () => () => {},
    },
    scheduleBlock: {
      type: Function,
      default: () => () => {},
    },
    copyBlockLink: {
      type: Function,
      default: () => () => {},
    },
    openBlockChatPopover: {
      type: Function,
      default: () => () => {},
    },
    onBlockSelectClick: {
      type: Function,
      default: () => () => false,
    },
    selectedBlockCount: {
      type: Number,
      default: 0,
    },
    bulkDeleteSelected: {
      type: Function,
      default: () => () => {},
    },
    bulkMoveSelectedUnder: {
      type: Function,
      default: () => () => {},
    },
    bulkMoveSelectedToToday: {
      type: Function,
      default: () => () => {},
    },
    selectionMode: {
      type: Boolean,
      default: false,
    },
    // Linked-references rendering mode. When true the block (and its
    // subtree) starts collapsed regardless of the block's own collapsed
    // flag, and expand/collapse toggles stay local instead of being
    // persisted — these blocks live on another page and collapsing them
    // in a references list shouldn't change how they render at home.
    referenceMode: {
      type: Boolean,
      default: false,
    },
  },
  data() {
    return {
      isCollapsed: this.referenceMode ? true : this.block.collapsed === true,
      showContextMenu: false,
      contextMenuPosition: { x: 0, y: 0 },
      contextMenuFocusedIndex: -1,
      contextMenuTypeahead: "",
      // Touch tracking for distinguishing taps from scrolls
      touchStartX: null,
      touchStartY: null,
      // Hashtag autocomplete state
      tagSuggestions: [],
      tagQueryStart: -1,
      tagQuery: "",
      tagSelectedIndex: 0,
      tagSearchToken: 0,
      // {{token}} autocomplete state (static vocabulary, issue #140)
      tokenSuggestions: [],
      tokenQueryStart: -1,
      tokenSelectedIndex: 0,
      // Shared by the hashtag and {{token}} popovers, which never show
      // at the same time. Flips above the block near the viewport
      // bottom (issue #257).
      suggestionPlacement: "below",
      suggestionMaxHeight: null,
      // Web archive state (loaded lazily for embed blocks)
      webArchive: null,
      webArchiveLoading: false,
      // Embed tag chip UI state
      addingEmbedTag: false,
      embedTagInputValue: "",
      embedTagSuggestions: [],
      embedTagSelectedIndex: 0,
      embedTagSearchToken: 0,
      // Asset-source rendering (csv/mmd/mermaid uploads). The bytes are
      // fetched lazily on mount when the asset's filename matches a
      // renderable extension; null until the fetch completes.
      assetSource: null,
      assetFetchError: null,
      assetFetchInFlight: false,
    };
  },
  computed: {
    isAutomationBlock() {
      return (this.block.tags || []).some((t) => t.name === "automation");
    },
    blockInContext() {
      return this.isBlockInContext(this.block.uuid);
    },
    canToggleCodeRender() {
      // Code-typed blocks: only those whose language has a specialized
      // renderer get the toggle. Plain code (python, js, …) renders the
      // same way either way so a toggle would be a no-op.
      if (this.block.block_type === "code") {
        const lang = (this.block.properties?.language || "").toLowerCase();
        return ["mermaid", "csv", "tsv"].includes(lang);
      }
      // Text-typed blocks: the toggle lights up if the content contains
      // an inline ```mermaid / ```csv / ```tsv fenced block. The
      // formatter applies the toggle to every inline fence in the block
      // together, so one block-level state covers however many fences
      // the user pasted in.
      const content = this.block.content || "";
      return /```(mermaid|csv|tsv)\b[^\n`]*\n[\s\S]*?```/i.test(content);
    },
    canToggleAssetRender() {
      // The toggle applies to anything we render inline — images, plus
      // the text-shaped types in detectedAssetType. Rule of thumb: if
      // the asset block has a non-chip default render, expose a way
      // back to the chip view.
      if (!this.hasAsset || this.isEmbed) return false;
      return this.assetIsImage || !!this.detectedAssetType;
    },
    canToggleRender() {
      return this.canToggleCodeRender || this.canToggleAssetRender;
    },
    isRenderedRaw() {
      return this.block.properties?.render === "raw";
    },
    canResetSize() {
      return !!this.block.properties?.size?.width;
    },
    detectedAssetType() {
      // Sniff a renderable type from the asset's original filename. Any
      // extension we know how to render lights up; everything else
      // continues to render as the default download chip.
      if (!this.hasAsset || this.assetIsImage) return null;
      const name = (this.block.asset.original_filename || "").toLowerCase();
      if (name.endsWith(".csv")) return "csv";
      if (name.endsWith(".tsv")) return "tsv";
      if (name.endsWith(".mmd") || name.endsWith(".mermaid")) return "mermaid";
      if (name.endsWith(".md") || name.endsWith(".markdown")) return "markdown";
      return null;
    },
    shouldRenderAsset() {
      // Render the inline view unless the user explicitly toggled to
      // raw. The fetch is a small text file so eager-loading is fine.
      return this.canToggleAssetRender && !this.isRenderedRaw;
    },
    assetRenderHtml() {
      // Compose the inline render HTML from the fetched bytes. Pure
      // computed so the template's v-html stays in sync if the user
      // toggles back to rendered after viewing raw.
      if (!this.assetSource) return "";
      if (
        this.detectedAssetType === "csv" ||
        this.detectedAssetType === "tsv"
      ) {
        if (!window.brainspreadCsv) return "";
        const delim = this.detectedAssetType === "tsv" ? "\t" : ",";
        const table = window.brainspreadCsv.renderCsvTable(
          this.assetSource,
          delim
        );
        return `<div class="block-csv-wrapper">${table}</div>`;
      }
      if (this.detectedAssetType === "mermaid") {
        const attr = String(this.assetSource)
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;")
          .replace(/"/g, "&quot;");
        return `<div class="block-mermaid-wrapper block-resizable"><div class="block-mermaid" data-mermaid-source="${attr}"></div><button type="button" class="block-mermaid-open" title="Open diagram in new tab" aria-label="Open diagram in new tab">↗</button><div class="block-resize-handle" aria-hidden="true"></div></div>`;
      }
      if (this.detectedAssetType === "markdown") {
        if (!window.marked || !window.DOMPurify) return "";
        // Touch the key so Vue tracks it as a dependency of this
        // computed — see brainspreadEmojiRenderMixin.
        void this.emojiRenderKey;
        // Per-call options (rather than marked.setOptions) so we don't
        // mutate global state shared with the chat panel. gfm + breaks
        // matches the chat panel's behavior, which is what users
        // already expect for markdown rendering in this app.
        const html = window.marked.parse(this.assetSource, {
          gfm: true,
          breaks: true,
        });
        const clean = window.DOMPurify.sanitize(html);
        // Emoji shortcodes — post-sanitize DOM walk so `:joy:` inside a
        // fenced block in the markdown asset stays literal.
        const rendered = window.brainspreadEmoji
          ? window.brainspreadEmoji.renderInHtml(clean)
          : clean;
        return `<div class="block-markdown">${rendered}</div>`;
      }
      return "";
    },
    blockSelected() {
      return this.isBlockSelected(this.block.uuid);
    },
    hasChildren() {
      return this.block.children?.length > 0;
    },
    isBeingMoved() {
      return !!this.moveDrag?.uuids?.has(this.block.uuid);
    },
    moveDropZone() {
      // 'before' | 'after' | 'child' when a live block drag hovers
      // this row; null otherwise. Drives the drop-indicator classes.
      return this.moveDropTarget && this.moveDropTarget.uuid === this.block.uuid
        ? this.moveDropTarget.zone
        : null;
    },
    childrenCount() {
      return this.block.children?.length || 0;
    },
    showTagSuggestions() {
      return this.tagQueryStart >= 0 && this.tagSuggestions.length > 0;
    },
    showTokenSuggestions() {
      return this.tokenQueryStart >= 0 && this.tokenSuggestions.length > 0;
    },
    suggestionsOpen() {
      return this.showTagSuggestions || this.showTokenSuggestions;
    },
    suggestionPopoverStyle() {
      return this.suggestionMaxHeight == null
        ? null
        : { maxHeight: `${this.suggestionMaxHeight}px` };
    },
    isEmbed() {
      return this.block.content_type === "embed" && !!this.block.media_url;
    },
    hasAsset() {
      return !!(this.block.asset && this.block.asset.uuid);
    },
    assetUrl() {
      if (!this.hasAsset) return "";
      return window.apiService.assetServeUrl(this.block.asset.uuid);
    },
    assetIsImage() {
      return this.hasAsset && this.block.asset.file_type === "image";
    },
    assetDisplayName() {
      if (!this.hasAsset) return "";
      const a = this.block.asset;
      return a.original_filename || `asset-${a.uuid.slice(0, 8)}`;
    },
    assetSizeLabel() {
      if (!this.hasAsset) return "";
      const bytes = this.block.asset.byte_size || 0;
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
      if (bytes < 1024 * 1024 * 1024)
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
      return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
    },
    // Block content with trailing hashtags stripped, for blocks where
    // we render the tags as chips. Without this, "caption #travel"
    // would display the inline #travel link AND the chip - two copies
    // of the same tag. Only swaps in for asset blocks; embed blocks
    // already use embedTitle which does the same trick, and plain text
    // blocks should keep inline hashtags as today.
    displayContent() {
      if (this.hasAsset && !this.isEmbed) {
        return this.embedContentParts.title;
      }
      return this.block.content;
    },
    embedHostname() {
      try {
        return new URL(this.block.media_url).hostname.replace(/^www\./, "");
      } catch (_) {
        return this.block.media_url || "";
      }
    },
    embedFaviconUrl() {
      try {
        const u = new URL(this.block.media_url);
        return `${u.origin}/favicon.ico`;
      } catch (_) {
        return "";
      }
    },
    embedContentParts() {
      // Split block.content into a "title" part and a list of trailing
      // hashtag slugs. Trailing tags are rendered as chips so the user can
      // tag a link without polluting the visible label.
      return BlockComponent.parseEmbedContent(this.block.content);
    },
    embedTitle() {
      // After archive capture completes, the backend overwrites
      // block.content with the extracted title. Before that, content is
      // just the URL, so fall back to the hostname for a cleaner card.
      const t = (this.embedContentParts.title || "").trim();
      if (!t) return this.embedHostname;
      if (t === this.block.media_url) return this.embedHostname;
      return t;
    },
    embedTags() {
      return this.embedContentParts.tags;
    },
    showEmbedTagSuggestions() {
      return this.addingEmbedTag && this.embedTagSuggestions.length > 0;
    },
    webArchiveReady() {
      return !!(this.webArchive && this.webArchive.status === "ready");
    },
    webArchiveInFlight() {
      return !!(
        this.webArchive &&
        (this.webArchive.status === "pending" ||
          this.webArchive.status === "in_progress")
      );
    },
    canRequestArchive() {
      // Show the "archive" CTA when we've confirmed there's no archive
      // yet, OR when the previous capture failed (acts as a retry). While
      // the initial lookup is in flight we don't know, so render nothing
      // to avoid a flash of the button that then disappears.
      if (this.webArchiveLoading || !this.block.media_url) return false;
      if (!this.webArchive) return true;
      return this.webArchive.status === "failed";
    },
    archiveButtonLabel() {
      return this.webArchive && this.webArchive.status === "failed"
        ? "retry"
        : "archive";
    },
    scheduledForLabel() {
      // "2026-04-30" -> "apr 30" (or "apr 30, 2027" for non-current year).
      // A timed due appends the time, e.g. "apr 30 3:00 PM".
      const raw = this.block.due_date;
      if (!raw) return "";
      const [y, m, d] = raw.split("-").map(Number);
      const months = [
        "jan",
        "feb",
        "mar",
        "apr",
        "may",
        "jun",
        "jul",
        "aug",
        "sep",
        "oct",
        "nov",
        "dec",
      ];
      const sameYear = y === new Date().getFullYear();
      const dateLabel = sameYear
        ? `${months[m - 1]} ${d}`
        : `${months[m - 1]} ${d}, ${y}`;
      const t = this.block.due_time;
      if (t) {
        return `${dateLabel} ${window.formatTimeForUser?.(t) || t}`;
      }
      return dateLabel;
    },
    reminderTimeLabel() {
      // Formatted per the user's 12h/24h preference, when a pending
      // reminder exists. Empty string otherwise.
      const t = this.block.pending_reminder_time;
      if (!t) return "";
      return window.formatTimeForUser?.(t) || t;
    },
    reminderDateLabel() {
      // Render the reminder date inline on the chip ONLY when it differs
      // from the due date — same date is the implicit common case.
      const r = this.block.pending_reminder_date;
      const d = this.block.due_date;
      if (!r || !d || r === d) return "";
      const [y, m, day] = r.split("-").map(Number);
      const months = [
        "jan",
        "feb",
        "mar",
        "apr",
        "may",
        "jun",
        "jul",
        "aug",
        "sep",
        "oct",
        "nov",
        "dec",
      ];
      const sameYear = y === new Date().getFullYear();
      return sameYear
        ? `${months[m - 1]} ${day}`
        : `${months[m - 1]} ${day}, ${y}`;
    },
    reminderInlineLabel() {
      // Single combined string so the date/time render with a guaranteed
      // separator. Splitting them across <span> + interpolation lets the
      // Vue compiler's whitespace-condense pass eat the space between
      // ("may 9" + "9:01 AM" → "may 99:01 AM"). Reading bug from staging.
      // Additional pending reminders collapse into a "+N" suffix — the
      // popover is the place to see/edit the full list.
      const t = this.reminderTimeLabel;
      const d = this.reminderDateLabel;
      let label = d && t ? `${d}, ${t}` : t || d;
      const extra = (this.block.pending_reminders || []).length - 1;
      if (label && extra > 0) label += ` +${extra}`;
      return label;
    },
    isOverdue() {
      const d = this.block.due_date;
      if (!d) return false;
      if (this.block.completed_at) return false;
      if (!["todo", "doing", "later"].includes(this.block.block_type)) {
        return false;
      }
      // en-CA toLocaleDateString gives YYYY-MM-DD in the user's local tz —
      // safest way to compare with the date string from the backend without
      // rolling our own tz handling.
      const todayISO = new Date().toLocaleDateString("en-CA");
      return d < todayISO;
    },
  },
  watch: {
    suggestionsOpen(open) {
      if (open) {
        this.addSuggestionViewportListeners();
      } else {
        this.removeSuggestionViewportListeners();
      }
    },
    tagSuggestions() {
      this.$nextTick(this.positionSuggestionPopover);
    },
    tokenSuggestions() {
      this.$nextTick(this.positionSuggestionPopover);
    },
    showContextMenu(val) {
      if (val) {
        // Remember where focus was (typing in this block, or not) before
        // the menu takes it, so Escape can hand it back.
        this._contextMenuReturn = window.blockFocus?.capture() || null;
        this.contextMenuFocusedIndex = 0;
        this.$nextTick(() => {
          this.focusContextMenuItem(0);
        });
      } else {
        this.contextMenuFocusedIndex = -1;
        this.resetContextMenuTypeahead();
      }
    },
    // For unarchived embeds, block.content holds the raw URL (paste
    // flow). Showing that in the label editor is confusing - the user
    // expects the visible label (hostname). Clear content on edit entry
    // so they get an empty textarea + placeholder; on blur, empty
    // content falls back to the hostname display via embedTitle.
    "block.isEditing"(isEditing) {
      if (
        isEditing &&
        this.isEmbed &&
        this.block.content === this.block.media_url
      ) {
        this.block.content = "";
      }
    },
  },

  mounted() {
    // Listen for the custom event to close menus
    document.addEventListener("closeBlockMenus", this.handleCloseBlockMenus);
    document.addEventListener(
      "openBlockContextMenu",
      this.handleOpenContextMenuEvent
    );
    document.addEventListener(
      "brainspread:archive-updated",
      this.handleArchiveUpdated
    );
    if (this.isEmbed) {
      this.loadWebArchive();
    }
    if (
      this.shouldRenderAsset &&
      this.detectedAssetType &&
      this.assetSource === null
    ) {
      this.fetchAssetSource();
    }
    this.applyContentRenderers();
  },
  updated() {
    // The block-content div uses v-html, so when the block's content
    // changes (edits, type swaps) Vue replaces the inner DOM with a fresh
    // placeholder. Re-run the dynamic renderers so the new DOM picks up
    // mermaid SVGs, syntax highlighting, etc.
    this.applyContentRenderers();
    // If the asset just became renderable (e.g. user toggled out of raw,
    // or the asset itself just got attached) and we haven't fetched the
    // bytes yet, kick that off.
    if (
      this.shouldRenderAsset &&
      this.detectedAssetType &&
      this.assetSource === null
    ) {
      this.fetchAssetSource();
    }
  },
  beforeUnmount() {
    // Clean up event listener
    document.removeEventListener("closeBlockMenus", this.handleCloseBlockMenus);
    document.removeEventListener(
      "openBlockContextMenu",
      this.handleOpenContextMenuEvent
    );
    document.removeEventListener(
      "brainspread:archive-updated",
      this.handleArchiveUpdated
    );
    this.removeSuggestionViewportListeners();
  },
  methods: {
    applyContentRenderers() {
      // Run after v-html replaces the block's display HTML so dynamic
      // renderers (mermaid SVG, Prism syntax highlighting, etc.) can
      // upgrade the static markup. Each renderer is no-op-cheap when
      // its targets aren't present.
      this.renderMermaidIfPresent();
      this.highlightCodeIfPresent();
      this.addCodeCopyButtonsIfPresent();
      this.applyResizableHandles();
    },

    ownResizableEls(selector) {
      // Scope subtree queries to THIS block's own resizable elements.
      // $el is the block's `[data-block-uuid]` root and contains the
      // children's DOM too, so an unscoped querySelectorAll would let
      // an ancestor block (usually with no saved size) stomp the width
      // a nested block just applied — nested image resizes looked
      // saved until the next render/reload, then snapped back.
      if (!this.$el || this.$el.nodeType !== 1) return [];
      return [...this.$el.querySelectorAll(selector)].filter(
        (el) => el.closest("[data-block-uuid]") === this.$el
      );
    },

    applyResizableHandles() {
      // Apply the persisted block-level width to every resizable
      // wrapper belonging to this block, and wire up corner-handle
      // drag. A block has a single properties.size today, so multiple
      // resizables in one block share the same width — fine for the
      // current shapes (one mermaid wrapper per block; an asset block
      // has either an image or a renderable text-shaped asset, never
      // both).
      if (!this.$el || this.$el.nodeType !== 1) return;
      // Bail mid-drag so we don't fight the in-progress resize by
      // re-applying the old saved width on a reactive re-render.
      if (this.$el.querySelector(".block-resize-handle.is-resizing")) return;
      const savedWidth = this.block.properties?.size?.width || null;
      const target = savedWidth ? String(savedWidth) : "";
      this.ownResizableEls(".block-resizable").forEach((el) => {
        if (el.dataset.savedSizeApplied === target) return;
        if (savedWidth) {
          el.style.width = `${savedWidth}px`;
          el.classList.add("has-saved-size");
        } else {
          el.style.width = "";
          el.classList.remove("has-saved-size");
        }
        el.dataset.savedSizeApplied = target;
      });
      this.ownResizableEls(
        ".block-resize-handle:not([data-resize-bound])"
      ).forEach((handle) => {
        handle.dataset.resizeBound = "true";
        handle.addEventListener("mousedown", (event) =>
          this.startResize(event, handle)
        );
      });
    },

    startResize(event, handle) {
      // Drag the corner handle to set wrapper width; height follows
      // from the SVG/img's `height: auto`, so the aspect ratio is
      // preserved without doing any math here.
      const wrapper = handle.closest(".block-resizable");
      if (!wrapper) return;
      event.preventDefault();
      event.stopPropagation();
      handle.classList.add("is-resizing");
      const startX = event.clientX;
      const startWidth = wrapper.getBoundingClientRect().width;
      const onMove = (e) => {
        const delta = e.clientX - startX;
        // Floor at 120px so the handle can't drag the wrapper into a
        // sliver that's hard to recover from.
        const next = Math.max(120, Math.round(startWidth + delta));
        wrapper.style.width = `${next}px`;
      };
      const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        handle.classList.remove("is-resizing");
        wrapper.classList.add("has-saved-size");
        const final = Math.round(wrapper.getBoundingClientRect().width);
        this.setBlockProperties(this.block, { size: { width: final } });
      };
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    },

    renderMermaidIfPresent() {
      // Skip the work if neither the helper nor any placeholder are
      // present. The helper takes care of one-shot mermaid initialization
      // and idempotent rendering.
      if (!window.brainspreadMermaid || !this.$el || this.$el.nodeType !== 1)
        return;
      if (!this.$el.querySelector || !this.$el.querySelector(".block-mermaid"))
        return;
      const appTheme =
        document.documentElement.getAttribute("data-theme") || "dark";
      window.brainspreadMermaid.renderIn(this.$el, appTheme);
    },

    highlightCodeIfPresent() {
      // Apply Prism syntax highlighting to any <code class="language-*">
      // emitted by formatContentWithTags. The autoloader fetches the
      // grammar for each language on first use; calling highlightElement
      // again on an already-tokenized node is a cheap no-op-ish retokenize.
      if (!window.Prism || !this.$el || this.$el.nodeType !== 1) return;
      const codeEls = this.$el.querySelectorAll(
        "pre.block-code > code[class*='language-']"
      );
      codeEls.forEach((el) => {
        try {
          window.Prism.highlightElement(el);
        } catch (_) {
          // Highlighting failures shouldn't take the block down; the
          // un-highlighted code is still legible.
        }
      });
    },

    addCodeCopyButtonsIfPresent() {
      // Inject a hover-revealed "copy" button into each plain code block.
      // Mermaid / CSV blocks render no <pre class="block-code"> so they're
      // skipped. The code HTML comes from formatContentWithTags via v-html,
      // so the button has to be wired here after mount/update rather than in
      // the template.
      if (!this.$el || this.$el.nodeType !== 1 || !this.$el.querySelector)
        return;
      const wrappers = this.$el.querySelectorAll(".block-code-wrapper");
      wrappers.forEach((wrapper) => {
        if (wrapper.querySelector(".block-code-copy")) return;
        const pre = wrapper.querySelector("pre.block-code");
        if (!pre) return;
        const codeEl = pre.querySelector("code") || pre;
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "block-code-copy";
        btn.textContent = "copy";
        btn.setAttribute("aria-label", "Copy code to clipboard");
        btn.addEventListener("click", (event) => {
          // Don't let the click fall through to the content-display handler,
          // which would drop the block into edit (or toggle selection).
          event.preventDefault();
          event.stopPropagation();
          this.copyCodeToClipboard(codeEl.textContent, btn);
        });
        wrapper.appendChild(btn);
      });
    },

    async copyCodeToClipboard(text, button) {
      const flashCopied = () => {
        button.textContent = "copied";
        button.classList.add("copied");
        setTimeout(() => {
          button.textContent = "copy";
          button.classList.remove("copied");
        }, 2000);
      };
      try {
        await navigator.clipboard.writeText(text);
        flashCopied();
      } catch (_) {
        // Fallback for contexts without the async clipboard API (e.g.
        // non-secure origins).
        const textArea = document.createElement("textarea");
        textArea.value = text;
        textArea.style.position = "fixed";
        textArea.style.opacity = "0";
        document.body.appendChild(textArea);
        textArea.select();
        try {
          document.execCommand("copy");
          flashCopied();
        } catch (err) {
          console.error("copy failed:", err);
        } finally {
          document.body.removeChild(textArea);
        }
      }
    },

    async loadWebArchive() {
      if (this.webArchiveLoading) return;
      this.webArchiveLoading = true;
      try {
        const result = await window.apiService.getWebArchive(this.block.uuid);
        if (result && result.success && result.data) {
          this.webArchive = result.data;
        }
      } catch (_) {
        // 404 is expected when capture hasn't happened yet; other errors
        // we'd rather ignore than show a scary error in the page.
      } finally {
        this.webArchiveLoading = false;
      }
    },

    handleArchiveUpdated(event) {
      const detail = event?.detail || {};
      if (detail.blockUuid === this.block.uuid) {
        this.loadWebArchive();
      }
    },

    requestArchive() {
      if (!this.block.media_url) return;
      // Page.js owns the capture/poll/toast flow. We just ask for it and
      // optimistically flip local state to "pending" so the button swaps
      // to "capturing…" immediately; the next archive-updated event
      // reconciles with whatever the server returns.
      this.webArchive = { status: "pending" };
      document.dispatchEvent(
        new CustomEvent("brainspread:request-archive", {
          detail: {
            blockUuid: this.block.uuid,
            url: this.block.media_url,
          },
        })
      );
    },

    async openArchivedCopy() {
      if (!this.webArchiveReady) return;
      try {
        const blob = await window.apiService.fetchWebArchiveReadableBlob(
          this.block.uuid
        );
        const objectUrl = URL.createObjectURL(blob);
        // Revoke after the tab had time to load; browsers will keep the
        // object alive while the tab is using it.
        window.open(objectUrl, "_blank", "noopener,noreferrer");
        setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
      } catch (error) {
        console.error("failed to open archived copy:", error);
        document.dispatchEvent(
          new CustomEvent("brainspread:toast", {
            detail: { message: "could not open archive", type: "error" },
          })
        );
      }
    },

    toggleBlockContext() {
      if (this.blockInContext) {
        this.onBlockRemoveFromContext(this.block.uuid);
      } else {
        this.onBlockAddToContext(this.block);
      }
    },
    // Touch handling methods to distinguish taps from scrolls
    handleBulletTouchStart(event) {
      this.handleTouchStart(event);
      if (this.moveDraggable) this.onMoveTouchStart(this.block, event);
    },
    handleTouchStart(event) {
      if (event.touches.length === 1) {
        this.touchStartX = event.touches[0].clientX;
        this.touchStartY = event.touches[0].clientY;
      }
    },
    isTapGesture(event) {
      // If we don't have a recorded touch start, assume it's not a valid tap
      if (this.touchStartX === null || this.touchStartY === null) {
        return false;
      }

      const touch = event.changedTouches[0];
      const deltaX = Math.abs(touch.clientX - this.touchStartX);
      const deltaY = Math.abs(touch.clientY - this.touchStartY);

      // Reset touch tracking
      this.touchStartX = null;
      this.touchStartY = null;

      // If the touch moved more than 10 pixels in any direction, it's a scroll not a tap
      const TAP_THRESHOLD = 10;
      return deltaX < TAP_THRESHOLD && deltaY < TAP_THRESHOLD;
    },
    handleContentTouchEnd(event) {
      if (this.isTapGesture(event)) {
        if (event.target.closest(".clickable-tag")) return;
        event.preventDefault();
        this.startEditing(this.block);
      }
    },
    handleTodoTouchEnd(event) {
      if (this.isTapGesture(event)) {
        event.preventDefault();
        if (
          ["todo", "doing", "done", "later", "wontdo"].includes(
            this.block.block_type
          )
        ) {
          // iOS keeps a focused textarea in view by snap-scrolling to
          // it whenever it thinks the input might leave the viewport.
          // Our preventDefault above suppresses the synthetic click
          // that would normally blur the textarea, so without this
          // the page yanks back to whatever block was being edited
          // every time the user toggles a bullet on a different
          // block. Explicitly blur it instead — `lastEditingBlockUuid`
          // still points at the editing block, so resuming is a tap
          // on its content away. Skip the blur when the user is
          // toggling the bullet of the SAME block they're editing
          // (e.g. marking the current TODO done while typing it),
          // since the keyboard staying up is the desired behavior
          // there.
          const active = document.activeElement;
          if (active && active.tagName === "TEXTAREA") {
            const wrapper = active.closest("[data-block-uuid]");
            const editingUuid = wrapper?.dataset?.blockUuid;
            if (editingUuid && editingUuid !== this.block.uuid) {
              active.blur();
            }
          }
          this.toggleBlockTodo(this.block);
        }
      }
    },
    async toggleCollapse() {
      const next = !this.isCollapsed;
      const previous = this.isCollapsed;
      this.isCollapsed = next;
      // In a linked-references list the block belongs to another page, so
      // keep the toggle local and don't persist it back to the source.
      if (this.referenceMode) {
        return;
      }
      this.block.collapsed = next;
      try {
        const result = await window.apiService.updateBlock(this.block.uuid, {
          collapsed: next,
          parent: this.block.parent ? this.block.parent.uuid : null,
        });
        if (!result || !result.success) {
          throw new Error("updateBlock did not succeed");
        }
      } catch (error) {
        console.error("failed to persist collapsed state:", error);
        this.isCollapsed = previous;
        this.block.collapsed = previous;
      }
    },
    closeOtherMenus() {
      // Dispatch a custom event to close all other menus
      document.dispatchEvent(
        new CustomEvent("closeBlockMenus", { detail: { except: this } })
      );
    },
    handleCloseBlockMenus(event) {
      // Close this menu if the event is not from this component
      if (event.detail.except !== this && this.showContextMenu) {
        this.hideContextMenu();
      }
    },
    showContextMenuAt(event) {
      event.preventDefault();
      event.stopPropagation();

      // Close any other open menus first
      this.closeOtherMenus();

      const menuWidth = 200; // min-width from CSS
      const shadowOffset = 4;
      const viewportWidth = window.innerWidth;
      const isMobile = window.innerWidth <= 768;
      const edgePadding = isMobile ? 20 : 10;
      const bottomPadding = isMobile ? 60 : 10;

      let x = event.clientX;
      let y = event.clientY;

      // Clamp X immediately (we know the menu width upfront)
      if (x + menuWidth + shadowOffset > viewportWidth - edgePadding) {
        x = viewportWidth - menuWidth - shadowOffset - edgePadding;
      }
      x = Math.max(edgePadding, x);

      this.contextMenuPosition = { x, y };
      this.showContextMenu = true;

      // After render, measure the actual menu height and reposition vertically if needed
      this.$nextTick(() => {
        const menuEl = this.$el.querySelector(".block-context-menu");
        if (!menuEl) return;
        const menuHeight = menuEl.offsetHeight;
        const viewportHeight = window.innerHeight;
        if (y + menuHeight + shadowOffset > viewportHeight - bottomPadding) {
          y = viewportHeight - menuHeight - shadowOffset - bottomPadding;
        }
        y = Math.max(edgePadding, y);
        this.contextMenuPosition = { x, y };
      });

      // Capture-phase outside-click / outside-touchend handlers so we
      // run BEFORE the target element's own handlers. Without this:
      // - On desktop, tapping another block both closed the menu AND
      //   fired the block's @click → started editing.
      // - On mobile, handleContentTouchEnd preventDefaults touchend
      //   (to suppress iOS double-tap zoom), which also suppresses
      //   the synthesized click — so a click-only listener never
      //   fired and the menu was effectively undismissable except
      //   by picking one of its items.
      // The setTimeout keeps the same click that opened us from
      // immediately closing us via the document handler.
      setTimeout(() => {
        document.addEventListener("click", this.handleOutsideMenuClick, true);
        document.addEventListener(
          "touchend",
          this.handleOutsideMenuClick,
          true
        );
      }, 10);
    },
    handleOutsideMenuClick(event) {
      // Skip clicks inside any context menu (this one or a sibling
      // EmbedContextMenu / BlockComponent menu) — they need to reach
      // their own item handlers. Capture-phase listeners fire before
      // bubble, so the @click.stop on the menu root can't help us
      // here; check by class instead.
      const target = event.target;
      if (target && target.closest && target.closest(".block-context-menu")) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      this.hideContextMenu();
    },
    hideContextMenu() {
      this.showContextMenu = false;
      document.removeEventListener("click", this.handleOutsideMenuClick, true);
      document.removeEventListener(
        "touchend",
        this.handleOutsideMenuClick,
        true
      );
    },

    // Back to the block, not the ⋮ button: that button is invisible
    // unless hovered, and other surfaces (the chat sidebar) hand focus
    // back to it later, which looked like nothing was selected.
    hideContextMenuAndRestoreFocus() {
      const snapshot = this._contextMenuReturn;
      this._contextMenuReturn = null;
      this.hideContextMenu();
      if (snapshot?.uuid === this.block.uuid) {
        window.blockFocus.resume(snapshot);
        return;
      }
      this.$nextTick(() => {
        const target =
          this.$el?.querySelector(".block-content-display") ||
          this.$el?.querySelector(".block-menu");
        if (target) target.focus();
      });
    },
    getContextMenuItems() {
      return Array.from(
        this.$el?.querySelectorAll(".block-context-menu [role='menuitem']") ||
          []
      );
    },

    focusContextMenuItem(index) {
      const items = this.getContextMenuItems();
      if (items[index]) {
        items[index].focus();
        this.contextMenuFocusedIndex = index;
      }
    },

    resetContextMenuTypeahead() {
      clearTimeout(this._contextMenuTypeaheadTimer);
      this._contextMenuTypeaheadTimer = null;
      this.contextMenuTypeahead = "";
    },

    // Type-to-select (#256): letters jump to the first item starting
    // with what's been typed, more letters narrow, backspace undoes, and
    // the buffer clears after a pause. Returns true when it handled the key.
    handleContextMenuTypeahead(event, items) {
      if (event.metaKey || event.ctrlKey || event.altKey) return false;
      const typeahead = window.menuTypeahead;
      if (!typeahead) return false;
      let query = this.contextMenuTypeahead;
      if (event.key === "Backspace") {
        if (!query) return false;
        query = query.slice(0, -1);
      } else if (event.key === " ") {
        // Space still activates the focused item unless we're mid-word
        // ("move t…").
        if (!query) return false;
        query += " ";
      } else if (event.key.length === 1) {
        query += event.key.toLowerCase();
      } else {
        return false;
      }
      event.preventDefault();
      this.contextMenuTypeahead = query;
      clearTimeout(this._contextMenuTypeaheadTimer);
      this._contextMenuTypeaheadTimer = setTimeout(
        () => this.resetContextMenuTypeahead(),
        typeahead.RESET_MS
      );
      if (!query) return true;
      const labels = items.map((item) =>
        typeahead.normalizeLabel(
          item.querySelector("span:last-child")?.textContent || item.textContent
        )
      );
      const index = typeahead.findMatch(
        labels,
        query,
        this.contextMenuFocusedIndex
      );
      if (index >= 0) this.focusContextMenuItem(index);
      return true;
    },

    handleContextMenuKeydown(event) {
      const items = this.getContextMenuItems();
      if (!items.length) return;
      if (this.handleContextMenuTypeahead(event, items)) return;

      switch (event.key) {
        case "ArrowDown":
          event.preventDefault();
          this.contextMenuFocusedIndex = Math.min(
            this.contextMenuFocusedIndex + 1,
            items.length - 1
          );
          this.focusContextMenuItem(this.contextMenuFocusedIndex);
          break;
        case "ArrowUp":
          event.preventDefault();
          this.contextMenuFocusedIndex = Math.max(
            this.contextMenuFocusedIndex - 1,
            0
          );
          this.focusContextMenuItem(this.contextMenuFocusedIndex);
          break;
        case "Escape":
        case "Tab":
          event.preventDefault();
          // Keep the keystroke inside the menu. Both app.js and Page.js
          // have document-level Escape handlers (close the left nav /
          // chat panel, exit selection mode); without this, dismissing
          // the context menu would also collapse an open sidebar in the
          // same keypress.
          event.stopPropagation();
          this.hideContextMenuAndRestoreFocus();
          break;
        case "Home":
          event.preventDefault();
          this.focusContextMenuItem(0);
          break;
        case "End":
          event.preventDefault();
          this.focusContextMenuItem(items.length - 1);
          break;
      }
    },

    async handleBlockDisplayKeydown(event) {
      // Alt+Shift+ArrowUp/Down: move block
      if (event.altKey && event.shiftKey && event.key === "ArrowUp") {
        event.preventDefault();
        const uuid = this.block.uuid;
        await this.moveBlockUp(this.block);
        this.refocusDisplay(uuid);
        return;
      }
      if (event.altKey && event.shiftKey && event.key === "ArrowDown") {
        event.preventDefault();
        const uuid = this.block.uuid;
        await this.moveBlockDown(this.block);
        this.refocusDisplay(uuid);
        return;
      }
      // Cmd/Ctrl+Shift+Backspace: delete block
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        event.key === "Backspace"
      ) {
        event.preventDefault();
        this.deleteBlock(this.block);
        return;
      }
      // Cmd/Ctrl+. or Shift+F10: open context menu
      if (
        ((event.metaKey || event.ctrlKey) && event.key === ".") ||
        (event.shiftKey && event.key === "F10")
      ) {
        event.preventDefault();
        this.openContextMenuAtBlock();
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        this.startEditing(this.block);
      }
    },

    openContextMenuAtBlock() {
      const menuBtn = this.$el?.querySelector(".block-menu");
      if (!menuBtn) return;
      const rect = menuBtn.getBoundingClientRect();

      // Reuse the same positioning logic as showContextMenuAt
      this.closeOtherMenus();

      const menuWidth = 200;
      const shadowOffset = 4;
      const viewportWidth = window.innerWidth;
      const isMobile = window.innerWidth <= 768;
      const edgePadding = isMobile ? 20 : 10;
      const bottomPadding = isMobile ? 60 : 10;

      let x = rect.left;
      let y = rect.bottom;

      if (x + menuWidth + shadowOffset > viewportWidth - edgePadding) {
        x = viewportWidth - menuWidth - shadowOffset - edgePadding;
      }
      x = Math.max(edgePadding, x);

      this.contextMenuPosition = { x, y };
      this.showContextMenu = true;

      this.$nextTick(() => {
        const menuEl = this.$el.querySelector(".block-context-menu");
        if (!menuEl) return;
        const menuHeight = menuEl.offsetHeight;
        const viewportHeight = window.innerHeight;
        if (y + menuHeight + shadowOffset > viewportHeight - bottomPadding) {
          y = viewportHeight - menuHeight - shadowOffset - bottomPadding;
        }
        y = Math.max(edgePadding, y);
        this.contextMenuPosition = { x, y };
      });

      // Same dual-listener pattern as showContextMenuAt — see the
      // comment block there for why click-only isn't sufficient.
      setTimeout(() => {
        document.addEventListener("click", this.handleOutsideMenuClick, true);
        document.addEventListener(
          "touchend",
          this.handleOutsideMenuClick,
          true
        );
      }, 10);
    },

    handleOpenContextMenuEvent(event) {
      if (event.detail?.uuid === this.block.uuid) {
        this.openContextMenuAtBlock();
      }
    },

    refocusDisplay(uuid) {
      this.$nextTick(() => {
        this.$nextTick(() => {
          const display = document.querySelector(
            `[data-block-uuid="${uuid}"] .block-content-display`
          );
          if (display) display.focus();
        });
      });
    },

    // --- Hashtag autocomplete ---
    // Detect a `#query` prefix ending at the cursor. Returns { start, query }
    // or null when the cursor isn't in a hashtag context.
    detectTagContext(value, caret) {
      if (caret == null || caret < 0) return null;
      const upToCaret = value.slice(0, caret);
      // Match an optional hashtag starting after whitespace or at string start.
      // Allow empty query so a bare `#` still triggers suggestions.
      const match = upToCaret.match(/(^|\s)#([a-zA-Z0-9_-]*)$/);
      if (!match) return null;
      const hashIndex = upToCaret.length - match[2].length - 1;
      return { start: hashIndex, query: match[2] };
    },
    closeTagSuggestions() {
      this.tagSuggestions = [];
      this.tagQueryStart = -1;
      this.tagQuery = "";
      this.tagSelectedIndex = 0;
    },
    async updateTagSuggestions(value, caret) {
      const ctx = this.detectTagContext(value, caret);
      if (!ctx) {
        this.closeTagSuggestions();
        return;
      }
      this.tagQueryStart = ctx.start;
      this.tagQuery = ctx.query;

      // Each search gets a monotonically increasing token so stale responses
      // (from slower earlier requests) don't overwrite newer results.
      const token = ++this.tagSearchToken;
      try {
        const result = await window.apiService.searchPages(ctx.query, 8);
        if (token !== this.tagSearchToken) return;
        if (this.tagQueryStart < 0) return;
        const pages = (result && result.data && result.data.pages) || [];
        this.tagSuggestions = pages;
        if (this.tagSelectedIndex >= pages.length) {
          this.tagSelectedIndex = 0;
        }
      } catch (error) {
        console.error("tag search failed:", error);
        if (token === this.tagSearchToken) this.tagSuggestions = [];
      }
    },
    insertTagSuggestion(page) {
      if (!page || this.tagQueryStart < 0) return;
      const textarea = this.$refs.blockTextarea;
      const content = this.block.content || "";
      const caret = textarea ? textarea.selectionEnd : content.length;
      const before = content.slice(0, this.tagQueryStart);
      const after = content.slice(caret);
      const inserted = `#${page.slug} `;
      const newContent = before + inserted + after;
      this.onBlockContentChange(this.block, newContent);
      this.closeTagSuggestions();
      // Restore caret just after the inserted tag+space.
      this.$nextTick(() => {
        if (textarea) {
          const pos = before.length + inserted.length;
          textarea.focus();
          textarea.setSelectionRange(pos, pos);
        }
      });
    },
    positionSuggestionPopover() {
      const popover =
        this.$refs.tagSuggestionsPopover || this.$refs.tokenSuggestionsPopover;
      if (!popover || !popover.parentElement) return;
      const anchor = popover.parentElement.getBoundingClientRect();
      const viewport =
        window.brainspreadPopoverPlacement.visibleViewportBounds(window);
      const result = window.brainspreadPopoverPlacement.placeAnchoredPopover({
        anchorTop: anchor.top,
        anchorBottom: anchor.bottom,
        // scrollHeight ignores the current max-height, so this is the
        // height the popover wants regardless of the last placement.
        popoverHeight: popover.scrollHeight + 2,
        viewportTop: viewport.top,
        viewportBottom: viewport.bottom,
        maxHeight: 240,
      });
      this.suggestionPlacement = result.placement;
      this.suggestionMaxHeight = result.maxHeight;
    },
    addSuggestionViewportListeners() {
      if (this._suggestionViewportListening) return;
      this._suggestionViewportListening = true;
      window.addEventListener("resize", this.positionSuggestionPopover);
      window.addEventListener("scroll", this.positionSuggestionPopover, {
        capture: true,
        passive: true,
      });
      if (window.visualViewport) {
        window.visualViewport.addEventListener(
          "resize",
          this.positionSuggestionPopover
        );
        window.visualViewport.addEventListener(
          "scroll",
          this.positionSuggestionPopover
        );
      }
    },
    removeSuggestionViewportListeners() {
      if (!this._suggestionViewportListening) return;
      this._suggestionViewportListening = false;
      window.removeEventListener("resize", this.positionSuggestionPopover);
      window.removeEventListener("scroll", this.positionSuggestionPopover, {
        capture: true,
      });
      if (window.visualViewport) {
        window.visualViewport.removeEventListener(
          "resize",
          this.positionSuggestionPopover
        );
        window.visualViewport.removeEventListener(
          "scroll",
          this.positionSuggestionPopover
        );
      }
    },
    // --- {{token}} autocomplete (issues #140, #228) ---
    // Same shape as the hashtag autocomplete above, against the static
    // CONTENT_TOKEN_VOCABULARY plus the user's cached custom variables.
    // Detect a `{{query` prefix ending at the cursor; returns
    // { start, query } or null.
    detectTokenContext(value, caret) {
      if (caret == null || caret < 0) return null;
      const upToCaret = value.slice(0, caret);
      const match = upToCaret.match(/\{\{([a-zA-Z0-9_.:|-]*)$/);
      if (!match) return null;
      const start = upToCaret.length - match[0].length;
      // `\{{` is the escape for a literal brace — never suggest there.
      if (start > 0 && upToCaret[start - 1] === "\\") return null;
      return { start, query: match[1] };
    },
    closeTokenSuggestions() {
      this.tokenSuggestions = [];
      this.tokenQueryStart = -1;
      this.tokenSelectedIndex = 0;
    },
    updateTokenSuggestions(value, caret) {
      const ctx = this.detectTokenContext(value, caret);
      if (!ctx) {
        this.closeTokenSuggestions();
        return;
      }
      const query = ctx.query.toLowerCase();
      const custom = customVariableCache.entries;
      if (!custom) {
        loadCustomVariableEntries().then(() => {
          const textarea = this.$refs.blockTextarea;
          if (this.tokenQueryStart >= 0 && textarea) {
            this.updateTokenSuggestions(
              this.block.content || "",
              textarea.selectionEnd
            );
          }
        });
      }
      const matches = [...(custom || []), ...CONTENT_TOKEN_VOCABULARY].filter(
        (entry) => entry.token.startsWith(query)
      );
      this.tokenQueryStart = ctx.start;
      this.tokenSuggestions = matches;
      if (this.tokenSelectedIndex >= matches.length) {
        this.tokenSelectedIndex = 0;
      }
    },
    tokenSuggestionLabel(entry) {
      return `{{${entry.token}}}`;
    },
    insertTokenSuggestion(entry) {
      if (!entry || this.tokenQueryStart < 0) return;
      const textarea = this.$refs.blockTextarea;
      const content = this.block.content || "";
      const caret = textarea ? textarea.selectionEnd : content.length;
      const before = content.slice(0, this.tokenQueryStart);
      const after = content.slice(caret);
      const inserted = `{{${entry.token}}}`;
      const newContent = before + inserted + after;
      this.onBlockContentChange(this.block, newContent);
      this.closeTokenSuggestions();
      this.$nextTick(() => {
        if (textarea) {
          // Open tokens ({{input:}}, {{count:}}) park the caret before
          // the closing braces so the argument can be typed straight in.
          const pos = entry.open
            ? before.length + inserted.length - 2
            : before.length + inserted.length;
          textarea.focus();
          textarea.setSelectionRange(pos, pos);
        }
      });
    },
    handleTextareaInput(event) {
      // A rejected save pins its error under the block; the next
      // keystroke means the user is addressing it.
      if (this.block.saveError) {
        this.block.saveError = null;
      }
      const value = event.target.value;
      this.onBlockContentChange(this.block, value);
      this.updateTagSuggestions(value, event.target.selectionEnd);
      this.updateTokenSuggestions(value, event.target.selectionEnd);
    },
    handleTextareaKeydown(event) {
      if (this.showTokenSuggestions) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          event.stopPropagation();
          this.tokenSelectedIndex =
            (this.tokenSelectedIndex + 1) % this.tokenSuggestions.length;
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          event.stopPropagation();
          this.tokenSelectedIndex =
            (this.tokenSelectedIndex - 1 + this.tokenSuggestions.length) %
            this.tokenSuggestions.length;
          return;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          const choice = this.tokenSuggestions[this.tokenSelectedIndex];
          if (choice) {
            event.preventDefault();
            event.stopPropagation();
            this.insertTokenSuggestion(choice);
            return;
          }
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          this.closeTokenSuggestions();
          return;
        }
      }
      if (this.showTagSuggestions) {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          event.stopPropagation();
          this.tagSelectedIndex =
            (this.tagSelectedIndex + 1) % this.tagSuggestions.length;
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          event.stopPropagation();
          this.tagSelectedIndex =
            (this.tagSelectedIndex - 1 + this.tagSuggestions.length) %
            this.tagSuggestions.length;
          return;
        }
        if (event.key === "Enter" || event.key === "Tab") {
          const choice = this.tagSuggestions[this.tagSelectedIndex];
          if (choice) {
            event.preventDefault();
            event.stopPropagation();
            this.insertTagSuggestion(choice);
            return;
          }
        }
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          this.closeTagSuggestions();
          return;
        }
      }
      this.onBlockKeyDown(event, this.block);
    },
    handleTextareaBlur() {
      // Delay close so a click on a suggestion item still registers.
      setTimeout(() => {
        this.closeTagSuggestions();
        this.closeTokenSuggestions();
      }, 150);
      this.stopEditing(this.block);
    },

    // --- Embed tag chips ---
    startAddEmbedTag() {
      this.addingEmbedTag = true;
      this.embedTagInputValue = "";
      this.embedTagSuggestions = [];
      this.embedTagSelectedIndex = 0;
      this.$nextTick(() => {
        const input = this.$refs.embedTagInput;
        if (input) input.focus();
      });
    },
    cancelAddEmbedTag() {
      this.addingEmbedTag = false;
      this.embedTagInputValue = "";
      this.embedTagSuggestions = [];
      this.embedTagSelectedIndex = 0;
    },
    handleEmbedTagInputBlur() {
      // Delay so a click on a suggestion still registers before close.
      setTimeout(() => this.cancelAddEmbedTag(), 150);
    },
    async handleEmbedTagInputChange() {
      const raw = (this.embedTagInputValue || "").trim();
      if (!raw) {
        this.embedTagSuggestions = [];
        this.embedTagSelectedIndex = 0;
        return;
      }
      const token = ++this.embedTagSearchToken;
      try {
        const result = await window.apiService.searchPages(raw, 8);
        if (token !== this.embedTagSearchToken) return;
        const pages = (result && result.data && result.data.pages) || [];
        // Hide pages already attached as a trailing tag on this embed.
        const existing = new Set(this.embedTags);
        this.embedTagSuggestions = pages.filter((p) => !existing.has(p.slug));
        if (this.embedTagSelectedIndex >= this.embedTagSuggestions.length) {
          this.embedTagSelectedIndex = 0;
        }
      } catch (error) {
        console.error("embed tag search failed:", error);
        if (token === this.embedTagSearchToken) {
          this.embedTagSuggestions = [];
        }
      }
    },
    handleEmbedTagInputKeydown(event) {
      if (event.key === "ArrowDown" && this.embedTagSuggestions.length) {
        event.preventDefault();
        this.embedTagSelectedIndex =
          (this.embedTagSelectedIndex + 1) % this.embedTagSuggestions.length;
        return;
      }
      if (event.key === "ArrowUp" && this.embedTagSuggestions.length) {
        event.preventDefault();
        this.embedTagSelectedIndex =
          (this.embedTagSelectedIndex - 1 + this.embedTagSuggestions.length) %
          this.embedTagSuggestions.length;
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        const choice = this.embedTagSuggestions[this.embedTagSelectedIndex];
        if (choice) {
          this.commitEmbedTag(choice.slug);
        } else {
          this.commitEmbedTag(this.embedTagInputValue);
        }
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        this.cancelAddEmbedTag();
        return;
      }
    },
    selectEmbedTagSuggestion(page) {
      this.commitEmbedTag(page.slug);
    },
    commitEmbedTag(rawSlug) {
      const slug = BlockComponent.slugifyTag(rawSlug);
      if (!slug) {
        this.cancelAddEmbedTag();
        return;
      }
      // Reject duplicates - the chip is already there.
      if (this.embedTags.includes(slug)) {
        this.cancelAddEmbedTag();
        return;
      }
      const current = this.block.content || "";
      const sep = current && !/\s$/.test(current) ? " " : "";
      const newContent = `${current}${sep}#${slug}`;
      this.cancelAddEmbedTag();
      this.onBlockContentChange(this.block, newContent);
      // Persist immediately - chips are click-to-commit, not editor input.
      this.persistEmbedContent(newContent);
    },
    removeEmbedTag(slug) {
      const current = this.block.content || "";
      const next = BlockComponent.removeTagFromContent(current, slug);
      if (next === current) return;
      this.onBlockContentChange(this.block, next);
      this.persistEmbedContent(next);
    },
    async persistEmbedContent(newContent) {
      try {
        const result = await window.apiService.updateBlock(this.block.uuid, {
          content: newContent,
          parent: this.block.parent ? this.block.parent.uuid : null,
        });
        if (!result || !result.success) {
          throw new Error("updateBlock did not succeed");
        }
        // Keep the optimistic-concurrency baseline in sync — this save
        // bumped the server content, so a later edit in this tab must
        // compare against the new value, not the pre-chip one.
        if (result.data && result.data.content !== undefined) {
          this.block._baseContent = result.data.content;
        }
        if (result.data && Array.isArray(result.data.tags)) {
          this.block.tags = result.data.tags;
        }
      } catch (error) {
        console.error("failed to persist embed tags:", error);
      }
    },

    handleContextMenuAction(action) {
      this.hideContextMenu();

      switch (action) {
        case "expand":
          if (this.hasChildren) this.isCollapsed = false;
          break;
        case "collapse":
          if (this.hasChildren) this.isCollapsed = true;
          break;
        case "indent":
          this.indentBlock(this.block);
          break;
        case "outdent":
          this.outdentBlock(this.block);
          break;
        case "delete":
          this.deleteBlock(this.block);
          break;
        case "addToContext":
          this.onBlockAddToContext(this.block);
          break;
        case "removeFromContext":
          this.onBlockRemoveFromContext(this.block.uuid);
          break;
        case "moveUp":
          this.moveBlockUp(this.block);
          break;
        case "moveDown":
          this.moveBlockDown(this.block);
          break;
        case "moveToToday":
          this.moveBlockToToday(this.block);
          break;
        case "runAutomation":
          this.runAutomation(this.block);
          break;
        case "moveToPage":
          this.openMovePagePicker(this.block);
          break;
        case "moveUnder":
          this.openMoveUnderPicker(this.block);
          break;
        case "blockInfo":
          this.openBlockInfoModal(this.block);
          break;
        case "history":
          this.openBlockHistoryModal(this.block);
          break;
        case "newBlockBefore":
          this.createBlockBefore(this.block);
          break;
        case "newBlockAfter":
          this.createBlockAfter(this.block);
          break;
        case "bulkDelete":
          this.bulkDeleteSelected();
          break;
        case "bulkMoveToToday":
          this.bulkMoveSelectedToToday();
          break;
        case "bulkMoveUnder":
          this.bulkMoveSelectedUnder();
          break;
        case "schedule":
          this.scheduleBlock(this.block);
          break;
        case "unschedule":
          this.scheduleBlock(this.block, { clear: true });
          break;
        case "openBlockChat":
          this.openBlockChatPopover(this.block);
          break;
        case "copyLink":
          this.copyBlockLink(this.block);
          break;
        case "attachFile":
          this.triggerAttachFilePicker();
          break;
        case "toggleCodeRender":
          this.toggleCodeRender();
          break;
        case "resetSize":
          this.resetSize();
          break;
      }
    },

    toggleCodeRender() {
      const next = this.isRenderedRaw ? "rendered" : "raw";
      this.setBlockProperties(this.block, { render: next });
    },

    resetSize() {
      // Clear the persisted size and the local DOM state so the
      // wrappers fall back to their natural defaults (image at
      // intrinsic size, mermaid at column width).
      this.setBlockProperties(this.block, { size: null });
      this.ownResizableEls(".block-resizable").forEach((el) => {
        el.style.width = "";
        el.classList.remove("has-saved-size");
        el.dataset.savedSizeApplied = "";
      });
    },

    async fetchAssetSource() {
      // Fetch the asset bytes so the inline csv/mermaid renderer has
      // text to work with. The serve endpoint is gated by the Django
      // session cookie (see core.views.me); same-origin fetch sends it
      // automatically.
      if (this.assetFetchInFlight || !this.hasAsset) return;
      this.assetFetchInFlight = true;
      this.assetFetchError = null;
      try {
        const response = await fetch(this.assetUrl, {
          credentials: "same-origin",
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        this.assetSource = await response.text();
      } catch (err) {
        this.assetFetchError = err && err.message ? err.message : String(err);
      } finally {
        this.assetFetchInFlight = false;
      }
    },

    triggerAttachFilePicker() {
      // Forward to the hidden <input type="file"> rendered inside this
      // block; the input's @change calls back into onBlockAttachPick on
      // the page, which posts to /api/assets/ and updates the block.
      const input = this.$refs.assetFileInput;
      if (input) input.click();
    },

    handleBlockDragOver(event) {
      const dt = event.dataTransfer;
      if (!dt) return;
      // Only claim the drop when the drag carries files. Without this,
      // users mid-text-drag would see a no-op cursor change. types
      // contains "Files" for OS file drags (Chrome/Firefox/Safari).
      if (dt.types && Array.from(dt.types).includes("Files")) {
        event.preventDefault();
        event.stopPropagation();
      }
    },

    handleBlockDrop(event) {
      const dt = event.dataTransfer;
      if (!dt || !dt.files || dt.files.length === 0) return;
      // Stop propagation so the page-level drop handler (which would
      // create a new bottom block) doesn't ALSO fire for the same drop.
      event.stopPropagation();
      this.onBlockDrop(event, this.block);
    },

    // Plain click on the block display starts editing. Modifier-clicks
    // (shift, cmd/ctrl) instead toggle selection / extend a range; in that
    // case we bail before calling startEditing. While in selection mode,
    // ANY click toggles selection — editing is suppressed entirely.
    handleDisplayClick(event) {
      if (event.target.closest(".clickable-tag")) return;
      if (
        this.selectionMode ||
        event.shiftKey ||
        event.metaKey ||
        event.ctrlKey
      ) {
        const handled = this.onBlockSelectClick(this.block, event);
        if (handled) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }
      this.startEditing(this.block);
    },

    handleSelectToggleClick(event) {
      event.preventDefault();
      event.stopPropagation();
      this.onBlockSelectClick(this.block, event);
    },

    // While in selection mode, the whole block row is a hit target, not just
    // the radio toggle. The bullet / content / toggle handlers stop
    // propagation when they handle a click, so this only fires for the
    // "dead" space (margins, gaps left of the content). Dedicated controls
    // — collapse toggle, menu button, links, embeds, form fields — keep
    // their own behavior and must not double-fire a selection toggle.
    handleRowClick(event) {
      if (!this.selectionMode) return;
      if (
        event.target.closest(
          "button, a, input, textarea, .block-asset, .block-embed-card"
        )
      ) {
        return;
      }
      const handled = this.onBlockSelectClick(this.block, event);
      if (handled) {
        event.preventDefault();
        event.stopPropagation();
      }
    },

    showBulkSelectionActions() {
      return this.blockSelected && this.selectedBlockCount >= 2;
    },
  },
  template: `
    <div class="block-wrapper" :class="{ 'child-block': block.parent, 'in-context': blockInContext, 'selected': blockSelected, 'in-selection-mode': selectionMode }" :data-block-uuid="block.uuid" @dragover="handleBlockDragOver" @drop="handleBlockDrop">
      <div class="block" :class="{ 'has-children': hasChildren, 'is-collapsed': hasChildren && isCollapsed, 'block-drop-before': moveDropZone === 'before', 'block-drop-after': moveDropZone === 'after', 'block-drop-child': moveDropZone === 'child', 'block-being-moved': isBeingMoved }" @click="handleRowClick($event)" @dragover="moveDraggable ? onMoveDragOver(block, $event) : null" @drop="moveDraggable ? onMoveDrop(block, $event) : null">
        <button
          v-if="selectionMode"
          type="button"
          class="block-select-toggle"
          :class="{ 'is-selected': blockSelected }"
          :aria-label="blockSelected ? 'Unselect block' : 'Select block'"
          :aria-pressed="blockSelected"
          @click="handleSelectToggleClick($event)"
        >{{ blockSelected ? '●' : '○' }}</button>
        <button
          v-if="hasChildren"
          @click="toggleCollapse"
          class="block-collapse-toggle"
          :class="{ 'collapsed': isCollapsed }"
          :title="isCollapsed ? 'Expand children' : 'Collapse children'"
        >
          {{ isCollapsed ? '▶' : '▼' }}
        </button>
        <div
          class="block-bullet"
          :class="{
            'todo': block.block_type === 'todo',
            'doing': block.block_type === 'doing',
            'done': block.block_type === 'done',
            'later': block.block_type === 'later',
            'wontdo': block.block_type === 'wontdo'
          }"
          :draggable="moveDraggable"
          @dragstart="moveDraggable ? onMoveDragStart(block, $event) : null"
          @dragend="moveDraggable ? onMoveDragEnd() : null"
          @click="selectionMode ? handleSelectToggleClick($event) : (['todo', 'doing', 'done', 'later', 'wontdo'].includes(block.block_type) ? toggleBlockTodo(block) : null)"
          @touchstart="handleBulletTouchStart"
          @touchend="selectionMode ? null : handleTodoTouchEnd($event)"
        >
          <span v-if="block.block_type === 'todo'">☐</span>
          <span v-else-if="block.block_type === 'doing'">◐</span>
          <span v-else-if="block.block_type === 'done'">☑</span>
          <span v-else-if="block.block_type === 'later'">☐</span>
          <span v-else-if="block.block_type === 'wontdo'">⊘</span>
          <span v-else>•</span>
        </div>
        <div v-if="hasAsset && !isEmbed" class="block-asset" @click.stop>
          <div
            v-if="assetIsImage && !isRenderedRaw"
            class="block-asset-image-wrapper block-resizable"
          >
            <img
              :src="assetUrl"
              :alt="assetDisplayName"
              class="block-asset-image"
              loading="lazy"
            />
            <div class="block-resize-handle" aria-hidden="true"></div>
          </div>
          <div
            v-else-if="shouldRenderAsset && assetSource !== null"
            class="block-asset-rendered"
            v-html="assetRenderHtml"
          ></div>
          <div
            v-else-if="shouldRenderAsset && assetFetchError"
            class="block-mermaid-error"
          >failed to load {{ assetDisplayName }}: {{ assetFetchError }}</div>
          <div
            v-else-if="shouldRenderAsset"
            class="block-asset-loading"
          >loading {{ assetDisplayName }}…</div>
          <a
            v-else
            :href="assetUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="block-asset-chip"
            :title="assetDisplayName"
          >
            <span class="block-asset-chip-icon">▤</span>
            <span class="block-asset-chip-name">{{ assetDisplayName }}</span>
            <span class="block-asset-chip-meta">{{ block.asset.file_type }} · {{ assetSizeLabel }}</span>
          </a>
          <!--
            Caption / text input below the image. For chip blocks we
            keep the textarea as a flex sibling of .block-asset (see
            the v-else-if branch further down) so chip + textarea sit
            on the same row. For image blocks the textarea sits
            inline below the image so the user can describe what's in
            the picture without hunting for a target outside the
            image's flex column.
          -->
          <div
            v-if="assetIsImage && !block.isEditing"
            class="block-content-display block-asset-caption"
            :class="{ completed: ['done', 'wontdo'].includes(block.block_type) }"
            tabindex="0"
            role="button"
            :aria-label="'Edit caption: ' + (block.content || 'empty')"
            @click="handleDisplayClick($event)"
            @keydown="handleBlockDisplayKeydown"
            @touchstart="handleTouchStart"
            @touchend="handleContentTouchEnd"
            v-html="formatContentWithTags(displayContent, block.block_type, block.properties) || '<span class=&quot;block-asset-caption-placeholder&quot;>add caption…</span>'"
          ></div>
          <div
            v-else-if="assetIsImage"
            class="block-content-wrapper block-asset-caption-wrapper"
          >
            <textarea
              :value="block.content"
              @input="handleTextareaInput"
              @keydown="handleTextareaKeydown"
              @paste="onBlockPaste($event, block)"
              @blur="handleTextareaBlur"
              class="block-content"
              :class="{ completed: ['done', 'wontdo'].includes(block.block_type) }"
              rows="1"
              placeholder="add caption…"
              ref="blockTextarea"
            ></textarea>
            <div
              v-if="block.saveError"
              class="block-save-error"
              role="alert"
            >{{ block.saveError }}</div>
          </div>
          <!--
            Tag chip strip - reuses the embed-tag plumbing (parser,
            state, methods) since it's all just a layer over
            block.content trailing hashtags. Same chips, same "+ tag"
            input, same suggestions; the only difference is where in
            the template they render.
          -->
          <div class="block-embed-tags" @click.stop>
            <a
              v-for="slug in embedTags"
              :key="slug"
              class="block-embed-tag-chip"
              :href="'/knowledge/page/' + slug + '/'"
              :data-tag="slug"
              @click.stop
            >
              <span class="block-embed-tag-chip-label">#{{ slug }}</span>
              <button
                type="button"
                class="block-embed-tag-chip-remove"
                :aria-label="'Remove tag ' + slug"
                title="Remove tag"
                @click.stop.prevent="removeEmbedTag(slug)"
              >×</button>
            </a>
            <div v-if="addingEmbedTag" class="block-embed-tag-input-wrapper">
              <input
                ref="embedTagInput"
                type="text"
                class="block-embed-tag-input"
                placeholder="tag…"
                v-model="embedTagInputValue"
                @input="handleEmbedTagInputChange"
                @keydown="handleEmbedTagInputKeydown"
                @blur="handleEmbedTagInputBlur"
              />
              <div
                v-if="showEmbedTagSuggestions"
                class="tag-suggestions block-embed-tag-suggestions"
                @mousedown.prevent
                role="listbox"
              >
                <button
                  v-for="(page, idx) in embedTagSuggestions"
                  :key="page.uuid || page.slug"
                  type="button"
                  role="option"
                  :aria-selected="idx === embedTagSelectedIndex"
                  class="tag-suggestion-item"
                  :class="{ 'is-selected': idx === embedTagSelectedIndex }"
                  @click="selectEmbedTagSuggestion(page)"
                  @mouseenter="embedTagSelectedIndex = idx"
                >
                  <span class="tag-suggestion-slug">#{{ page.slug }}</span>
                  <span v-if="page.title && page.title !== page.slug" class="tag-suggestion-title">{{ page.title }}</span>
                </button>
              </div>
            </div>
            <button
              v-else
              type="button"
              class="block-embed-tag-add"
              title="Add a tag"
              @click.stop="startAddEmbedTag"
            >+ tag</button>
          </div>
        </div>
        <input
          ref="assetFileInput"
          type="file"
          class="block-asset-file-input"
          style="display: none;"
          @change="onBlockAttachPick($event, block)"
        />
        <div
          v-if="isEmbed"
          class="block-embed-card"
          tabindex="0"
          :aria-label="'Embed: ' + embedTitle + ' — ' + block.media_url"
        >
          <img
            v-if="embedFaviconUrl"
            class="block-embed-favicon"
            :src="embedFaviconUrl"
            alt=""
            @error="$event.target.style.display='none'"
          />
          <div class="block-embed-body">
            <textarea
              v-if="block.isEditing"
              :value="block.content"
              @input="handleTextareaInput"
              @keydown="handleTextareaKeydown"
              @blur="handleTextareaBlur"
              class="block-embed-title-input"
              rows="1"
              placeholder="label this link…"
              ref="blockTextarea"
            ></textarea>
            <div
              v-if="block.isEditing && block.saveError"
              class="block-save-error"
              role="alert"
            >{{ block.saveError }}</div>
            <div
              v-else
              class="block-embed-title block-embed-title-clickable"
              tabindex="0"
              role="button"
              :aria-label="'Edit label: ' + embedTitle"
              @click.stop="startEditing(block)"
              @keydown="handleBlockDisplayKeydown"
              v-html="formatContentWithTags(embedTitle)"
            ></div>
            <div class="block-embed-host">
              <span class="block-embed-url">{{ block.media_url }}</span>
              <span v-if="webArchive && (webArchive.status === 'pending' || webArchive.status === 'in_progress')" class="block-embed-status">· capturing…</span>
              <span v-else-if="webArchive && webArchive.status === 'failed'" class="block-embed-status block-embed-status-failed">· capture failed</span>
            </div>
            <div class="block-embed-tags" @click.stop>
              <a
                v-for="slug in embedTags"
                :key="slug"
                class="block-embed-tag-chip"
                :href="'/knowledge/page/' + slug + '/'"
                :data-tag="slug"
                @click.stop
              >
                <span class="block-embed-tag-chip-label">#{{ slug }}</span>
                <button
                  type="button"
                  class="block-embed-tag-chip-remove"
                  :aria-label="'Remove tag ' + slug"
                  title="Remove tag"
                  @click.stop.prevent="removeEmbedTag(slug)"
                >×</button>
              </a>
              <div v-if="addingEmbedTag" class="block-embed-tag-input-wrapper">
                <input
                  ref="embedTagInput"
                  type="text"
                  class="block-embed-tag-input"
                  placeholder="tag…"
                  v-model="embedTagInputValue"
                  @input="handleEmbedTagInputChange"
                  @keydown="handleEmbedTagInputKeydown"
                  @blur="handleEmbedTagInputBlur"
                />
                <div
                  v-if="showEmbedTagSuggestions"
                  class="tag-suggestions block-embed-tag-suggestions"
                  @mousedown.prevent
                  role="listbox"
                >
                  <button
                    v-for="(page, idx) in embedTagSuggestions"
                    :key="page.uuid || page.slug"
                    type="button"
                    role="option"
                    :aria-selected="idx === embedTagSelectedIndex"
                    class="tag-suggestion-item"
                    :class="{ 'is-selected': idx === embedTagSelectedIndex }"
                    @click="selectEmbedTagSuggestion(page)"
                    @mouseenter="embedTagSelectedIndex = idx"
                  >
                    <span class="tag-suggestion-slug">#{{ page.slug }}</span>
                    <span v-if="page.title && page.title !== page.slug" class="tag-suggestion-title">{{ page.title }}</span>
                  </button>
                </div>
              </div>
              <button
                v-else
                type="button"
                class="block-embed-tag-add"
                title="Add a tag"
                @click.stop="startAddEmbedTag"
              >+ tag</button>
            </div>
          </div>
          <button
            v-if="canRequestArchive"
            type="button"
            class="block-embed-link block-embed-link-text"
            :title="archiveButtonLabel === 'retry' ? 'Retry capture' : 'Archive this page for later'"
            @click.stop="requestArchive"
          >{{ archiveButtonLabel }}</button>
          <button
            v-else-if="webArchiveReady"
            type="button"
            class="block-embed-link block-embed-link-text"
            title="Open saved archive"
            @click.stop="openArchivedCopy"
          >open archive</button>
          <a
            :href="block.media_url"
            target="_blank"
            rel="noopener noreferrer"
            class="block-embed-link"
            title="Open original"
            @click.stop
          >↗</a>
        </div>
        <!--
          Outer display chain: skipped for image-asset blocks because
          the caption renders INSIDE .block-asset above (so it stacks
          below the image instead of getting squeezed off to the
          right of it as a flex sibling).
        -->
        <div
          v-else-if="!block.isEditing && !(hasAsset && assetIsImage)"
          class="block-content-display"
          :class="{ 'completed': ['done', 'wontdo'].includes(block.block_type) }"
          tabindex="0"
          role="button"
          :aria-label="'Edit block: ' + (block.content || 'empty block')"
          @click="handleDisplayClick($event)"
          @keydown="handleBlockDisplayKeydown"
          @touchstart="handleTouchStart"
          @touchend="handleContentTouchEnd"
          v-html="formatContentWithTags(displayContent, block.block_type, block.properties)"
        ></div>
        <div
          v-else-if="!(hasAsset && assetIsImage)"
          class="block-content-wrapper"
        >
          <textarea
            :value="block.content"
            @input="handleTextareaInput"
            @keydown="handleTextareaKeydown"
            @paste="onBlockPaste($event, block)"
            @blur="handleTextareaBlur"
            class="block-content"
            :class="{ 'completed': ['done', 'wontdo'].includes(block.block_type) }"
            rows="1"
            placeholder="start writing..."
            ref="blockTextarea"
          ></textarea>
          <!--
            Rejected-save error, pinned under the block so the fix
            guidance (e.g. the {{token}} vocabulary) stays visible
            while the user corrects the text. A toast is missable and
            gone by the time they re-read their content; this clears
            on the next keystroke or a successful save.
          -->
          <div
            v-if="block.saveError"
            class="block-save-error"
            role="alert"
          >{{ block.saveError }}</div>
          <div
            v-if="showTagSuggestions"
            ref="tagSuggestionsPopover"
            class="tag-suggestions"
            :class="{ 'tag-suggestions-above': suggestionPlacement === 'above' }"
            :style="suggestionPopoverStyle"
            @mousedown.prevent
            role="listbox"
          >
            <button
              v-for="(page, idx) in tagSuggestions"
              :key="page.uuid || page.slug"
              type="button"
              role="option"
              :aria-selected="idx === tagSelectedIndex"
              class="tag-suggestion-item"
              :class="{ 'is-selected': idx === tagSelectedIndex }"
              @click="insertTagSuggestion(page)"
              @mouseenter="tagSelectedIndex = idx"
            >
              <span class="tag-suggestion-slug">#{{ page.slug }}</span>
              <span v-if="page.title && page.title !== page.slug" class="tag-suggestion-title">{{ page.title }}</span>
            </button>
          </div>
          <div
            v-if="showTokenSuggestions"
            ref="tokenSuggestionsPopover"
            class="tag-suggestions"
            :class="{ 'tag-suggestions-above': suggestionPlacement === 'above' }"
            :style="suggestionPopoverStyle"
            @mousedown.prevent
            role="listbox"
          >
            <button
              v-for="(entry, idx) in tokenSuggestions"
              :key="entry.token"
              type="button"
              role="option"
              :aria-selected="idx === tokenSelectedIndex"
              class="tag-suggestion-item"
              :class="{ 'is-selected': idx === tokenSelectedIndex }"
              @click="insertTokenSuggestion(entry)"
              @mouseenter="tokenSelectedIndex = idx"
            >
              <span class="tag-suggestion-slug" v-text="tokenSuggestionLabel(entry)"></span>
              <span class="tag-suggestion-title">{{ entry.hint }}</span>
            </button>
          </div>
        </div>
        <button
          v-if="hasChildren && isCollapsed"
          @click="toggleCollapse"
          class="block-collapsed-indicator"
          :title="'Expand ' + childrenCount + ' hidden ' + (childrenCount === 1 ? 'block' : 'blocks')"
          :aria-label="'Expand ' + childrenCount + ' hidden ' + (childrenCount === 1 ? 'block' : 'blocks')"
        >… {{ childrenCount }}</button>
        <button
          v-if="block.due_date"
          type="button"
          class="block-due-pill"
          :class="{ 'overdue': isOverdue }"
          @click.stop="scheduleBlock(block)"
          :title="'Due ' + scheduledForLabel + (reminderTimeLabel ? ' · reminder at ' + reminderTimeLabel : '') + (isOverdue ? ' (overdue)' : '') + ' — click to change'"
        ><svg class="block-due-icon" viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><rect x="2" y="3" width="12" height="11" rx="0"/><line x1="2" y1="6.5" x2="14" y2="6.5"/><line x1="5.5" y1="1.5" x2="5.5" y2="4.5"/><line x1="10.5" y1="1.5" x2="10.5" y2="4.5"/></g></svg> {{ scheduledForLabel }}<span v-if="reminderTimeLabel"> · <svg class="block-due-icon" viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><circle cx="8" cy="8" r="6.25"/><polyline points="8,4.5 8,8 11,9.5"/></g></svg> {{ reminderInlineLabel }}</span></button>
        <button
          v-else
          type="button"
          class="block-due-add"
          @click.stop="scheduleBlock(block)"
          title="Schedule this block"
          aria-label="Schedule this block"
        ><svg class="block-due-icon" viewBox="0 0 16 16" width="11" height="11" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><rect x="2" y="3" width="12" height="11" rx="0"/><line x1="2" y1="6.5" x2="14" y2="6.5"/><line x1="5.5" y1="1.5" x2="5.5" y2="4.5"/><line x1="10.5" y1="1.5" x2="10.5" y2="4.5"/></g></svg></button>
        <button
          @click="showContextMenuAt($event)"
          @contextmenu="showContextMenuAt($event)"
          class="block-menu"
          title="Block options"
        >⋮</button>
      </div>
      
      <!-- Context Menu -->
      <div v-if="showContextMenu" class="block-context-menu" :style="{ left: contextMenuPosition.x + 'px', top: contextMenuPosition.y + 'px' }" @click.stop @keydown="handleContextMenuKeydown" role="menu">
        <button class="context-menu-item" role="menuitem" tabindex="-1" v-if="isAutomationBlock" @click="handleContextMenuAction('runAutomation')">
          <span class="context-menu-icon">▸</span>
          <span>run automation</span>
        </button>
        <button class="context-menu-item" role="menuitem" tabindex="-1" v-if="hasChildren && isCollapsed" @click="handleContextMenuAction('expand')">
          <span class="context-menu-icon">▶</span>
          <span>expand</span>
        </button>
        <button class="context-menu-item" role="menuitem" tabindex="-1" v-if="hasChildren && !isCollapsed" @click="handleContextMenuAction('collapse')">
          <span class="context-menu-icon">▼</span>
          <span>collapse</span>
        </button>
        <div class="context-menu-separator" v-if="hasChildren"></div>
        <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('indent')">
          <span class="context-menu-icon">→</span>
          <span>indent</span>
        </button>
        <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('outdent')">
          <span class="context-menu-icon">←</span>
          <span>outdent</span>
        </button>
        <div class="context-menu-separator"></div>
        <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('moveUp')">
          <span class="context-menu-icon">↑</span>
          <span>move up</span>
        </button>
        <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('moveDown')">
          <span class="context-menu-icon">↓</span>
          <span>move down</span>
        </button>
        <div class="context-menu-separator"></div>
        <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('newBlockBefore')">
          <span class="context-menu-icon">+</span>
          <span>new block before</span>
        </button>
        <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('newBlockAfter')">
          <span class="context-menu-icon">+</span>
          <span>new block after</span>
        </button>
        <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('moveToToday')">
          <span class="context-menu-icon">⇨</span>
          <span>move to today's daily</span>
        </button>
        <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('moveToPage')">
          <span class="context-menu-icon">→</span>
          <span>move to page…</span>
        </button>
        <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('moveUnder')">
          <span class="context-menu-icon">⤷</span>
          <span>move under block…</span>
        </button>
        <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('copyLink')">
          <span class="context-menu-icon">↗</span>
          <span>copy link to block</span>
        </button>
        <div class="context-menu-separator"></div>
        <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('attachFile')">
          <span class="context-menu-icon">▤</span>
          <span>attach file…</span>
        </button>
        <template v-if="canToggleRender || canResetSize">
          <div class="context-menu-separator"></div>
          <button v-if="canToggleRender" class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('toggleCodeRender')">
            <span class="context-menu-icon">⇄</span>
            <span>{{ isRenderedRaw ? 'show as rendered' : 'show as raw' }}</span>
          </button>
          <button v-if="canResetSize" class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('resetSize')">
            <span class="context-menu-icon">↺</span>
            <span>reset size</span>
          </button>
        </template>
        <div class="context-menu-separator"></div>
        <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('schedule')">
          <span class="context-menu-icon"><svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"><rect x="2" y="3" width="12" height="11" rx="0"/><line x1="2" y1="6.5" x2="14" y2="6.5"/><line x1="5.5" y1="1.5" x2="5.5" y2="4.5"/><line x1="10.5" y1="1.5" x2="10.5" y2="4.5"/></g></svg></span>
          <span>{{ block.due_date ? 'reschedule...' : 'schedule...' }}</span>
        </button>
        <button class="context-menu-item" role="menuitem" tabindex="-1" v-if="block.due_date" @click="handleContextMenuAction('unschedule')">
          <span class="context-menu-icon">✕</span>
          <span>clear schedule</span>
        </button>
        <div class="context-menu-separator"></div>
        <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('openBlockChat')">
          <span class="context-menu-icon">✦</span>
          <span>ai chat for this block...</span>
        </button>
        <button class="context-menu-item" role="menuitem" tabindex="-1" v-if="!blockInContext" @click="handleContextMenuAction('addToContext')">
          <span class="context-menu-icon">+</span>
          <span>add to ai context</span>
        </button>
        <button class="context-menu-item" role="menuitem" tabindex="-1" v-if="blockInContext" @click="handleContextMenuAction('removeFromContext')">
          <span class="context-menu-icon">-</span>
          <span>remove from ai context</span>
        </button>
        <div class="context-menu-separator"></div>
        <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('blockInfo')">
          <span class="context-menu-icon">i</span>
          <span>block info...</span>
        </button>
        <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('history')">
          <span class="context-menu-icon">⧗</span>
          <span>history...</span>
        </button>
        <button class="context-menu-item context-menu-danger" role="menuitem" tabindex="-1" @click="handleContextMenuAction('delete')">
          <span class="context-menu-icon">×</span>
          <span>delete</span>
        </button>
        <template v-if="showBulkSelectionActions()">
          <div class="context-menu-separator"></div>
          <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('bulkMoveToToday')">
            <span class="context-menu-icon">⇨</span>
            <span>move {{ selectedBlockCount }} selected to today</span>
          </button>
          <button class="context-menu-item" role="menuitem" tabindex="-1" @click="handleContextMenuAction('bulkMoveUnder')">
            <span class="context-menu-icon">⤷</span>
            <span>move {{ selectedBlockCount }} selected under…</span>
          </button>
          <button class="context-menu-item context-menu-danger" role="menuitem" tabindex="-1" @click="handleContextMenuAction('bulkDelete')">
            <span class="context-menu-icon">×</span>
            <span>delete {{ selectedBlockCount }} selected</span>
          </button>
        </template>
        <div v-if="contextMenuTypeahead" class="context-menu-typeahead" aria-live="polite">{{ contextMenuTypeahead }}</div>
      </div>
      
      <!-- Recursively render children -->
      <div v-if="block.children && block.children.length && !isCollapsed" class="block-children">
        <BlockComponent
          v-for="child in block.children"
          :key="child.uuid"
          :block="child"
          :onBlockContentChange="onBlockContentChange"
          :onBlockKeyDown="onBlockKeyDown"
          :startEditing="startEditing"
          :stopEditing="stopEditing"
          :deleteBlock="deleteBlock"
          :toggleBlockTodo="toggleBlockTodo"
          :setBlockProperties="setBlockProperties"
          :formatContentWithTags="formatContentWithTags"
          :isBlockInContext="isBlockInContext"
          :isBlockSelected="isBlockSelected"
          :onBlockAddToContext="onBlockAddToContext"
          :onBlockRemoveFromContext="onBlockRemoveFromContext"
          :indentBlock="indentBlock"
          :outdentBlock="outdentBlock"
          :createBlockAfter="createBlockAfter"
          :createBlockBefore="createBlockBefore"
          :moveBlockUp="moveBlockUp"
          :moveBlockDown="moveBlockDown"
          :moveBlockToToday="moveBlockToToday"
                :runAutomation="runAutomation"
          :openMovePagePicker="openMovePagePicker"
          :openMoveUnderPicker="openMoveUnderPicker"
          :moveDraggable="moveDraggable"
          :moveDropTarget="moveDropTarget"
          :moveDrag="moveDrag"
          :onMoveDragStart="onMoveDragStart"
          :onMoveDragOver="onMoveDragOver"
          :onMoveDrop="onMoveDrop"
          :onMoveDragEnd="onMoveDragEnd"
          :onMoveTouchStart="onMoveTouchStart"
          :openBlockInfoModal="openBlockInfoModal"
          :openBlockHistoryModal="openBlockHistoryModal"
          :onBlockPaste="onBlockPaste"
          :onBlockDrop="onBlockDrop"
          :onBlockAttachPick="onBlockAttachPick"
          :scheduleBlock="scheduleBlock"
          :copyBlockLink="copyBlockLink"
          :openBlockChatPopover="openBlockChatPopover"
          :onBlockSelectClick="onBlockSelectClick"
          :selectedBlockCount="selectedBlockCount"
          :bulkDeleteSelected="bulkDeleteSelected"
          :bulkMoveSelectedToToday="bulkMoveSelectedToToday"
          :bulkMoveSelectedUnder="bulkMoveSelectedUnder"
          :selectionMode="selectionMode"
          :reference-mode="referenceMode"
        />
      </div>
    </div>
  `,
};

// Parse embed-block content into a "title" portion and an array of trailing
// hashtag slugs. Trailing tags are stripped from the displayed title and
// rendered as chips on the embed card so the visible label stays clean.
BlockComponent.parseEmbedContent = function parseEmbedContent(content) {
  if (!content) return { title: "", tags: [] };
  const original = content;
  // Match a trailing run of `#tag` tokens. Either the first token sits at the
  // very start of the string, or every token is preceded by whitespace.
  const trailingRe = /(?:^|\s)#[a-zA-Z0-9_-]+(?:\s+#[a-zA-Z0-9_-]+)*\s*$/;
  const match = original.match(trailingRe);
  if (!match) return { title: original.trim(), tags: [] };
  const tagPart = match[0];
  const titlePart = original.slice(0, original.length - tagPart.length).trim();
  const tagMatches = tagPart.match(/#([a-zA-Z0-9_-]+)/g) || [];
  const seen = new Set();
  const tags = [];
  tagMatches.forEach((t) => {
    const slug = t.slice(1);
    if (!seen.has(slug)) {
      seen.add(slug);
      tags.push(slug);
    }
  });
  return { title: titlePart, tags };
};

// Convert a free-text input into a tag slug compatible with the existing
// hashtag regex (alphanumerics, underscore, hyphen). Spaces become hyphens.
BlockComponent.slugifyTag = function slugifyTag(raw) {
  if (!raw) return "";
  return String(raw)
    .trim()
    .toLowerCase()
    .replace(/^#+/, "")
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9_-]/g, "")
    .replace(/^[-_]+|[-_]+$/g, "");
};

// Remove a `#slug` from content. Strips a single preceding whitespace
// character along with the tag so we don't leave a stray space behind.
// Slugs are [a-zA-Z0-9_-], none of which need regex escaping.
BlockComponent.removeTagFromContent = function removeTagFromContent(
  content,
  slug
) {
  if (!content || !slug) return content;
  const re = new RegExp(`(^|\\s)#${slug}(?![a-zA-Z0-9_-])`, "g");
  return content.replace(re, "").trimEnd();
};

// Make it available globally
window.BlockComponent = BlockComponent;
