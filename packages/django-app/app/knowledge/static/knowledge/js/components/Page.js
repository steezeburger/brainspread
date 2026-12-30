// Page Component - Complete page handler with data loading and rendering

// Ordered list of available sort modes for the page's top-level blocks.
// Order matters: the dropdown renders entries in this sequence, with a
// separator before each new sort key. `manual` is the default and means
// "leave directBlocks alone" — drag-and-drop and move-up/down still
// write the real `order` field, so toggling back to manual restores
// the user-curated arrangement. Persisted per-page in localStorage
// keyed by page uuid.
const PAGE_SORT_OPTIONS = [
  { mode: "manual", label: "manual order", group: "manual" },
  { mode: "created-desc", label: "created · newest", group: "created" },
  { mode: "created-asc", label: "created · oldest", group: "created" },
  { mode: "updated-desc", label: "updated · newest", group: "updated" },
  { mode: "updated-asc", label: "updated · oldest", group: "updated" },
  {
    mode: "scheduled-asc",
    label: "scheduled · soonest",
    group: "scheduled",
  },
  {
    mode: "scheduled-desc",
    label: "scheduled · latest",
    group: "scheduled",
  },
  { mode: "type", label: "type · A to Z", group: "type" },
];
const PAGE_SORT_MODES = new Set(PAGE_SORT_OPTIONS.map((o) => o.mode));
const PAGE_SORT_LABELS = Object.fromEntries(
  PAGE_SORT_OPTIONS.map((o) => [o.mode, o.label])
);
const PAGE_SORT_STORAGE_PREFIX = "bs:page-sort:";

const Page = {
  mixins: [
    window.brainspreadEmojiRenderMixin || {},
    window.brainspreadEscapeCaptureMixin || {},
  ],
  components: {
    BlockComponent: window.BlockComponent || {},
    Whiteboard: window.Whiteboard || {},
    ScheduleBlockPopover: window.ScheduleBlockPopover || {},
    BlockChatPopover: window.BlockChatPopover || {},
    BlockInfoModal: window.BlockInfoModal || {},
    HistoryModal: window.HistoryModal || {},
    QueryEmbedBlock: window.QueryEmbedBlock || {},
  },
  props: {
    chatContextBlocks: {
      type: Array,
      default: () => [],
    },
    isBlockInContext: {
      type: Function,
      default: () => () => false,
    },
  },
  emits: [
    "block-add-to-context",
    "block-remove-from-context",
    "visible-blocks-changed",
    "page-loaded",
  ],
  data() {
    return {
      // Page data
      pageSlug: this.getSlugFromURL(),
      // The root route (/knowledge/, no slug in the path) means "today":
      // the date is resolved here instead of redirecting to a dated URL,
      // so the app has a stable entry point that can be bookmarked or
      // added to a phone's home screen without pinning the day it was
      // installed on.
      currentDate: this.getDateFromURL() || this.getRootRouteDate(),
      // Monitor mode (?monitor=1): read-only wall-display mode. Editing
      // is disabled, the page silently re-fetches every few seconds, and
      // the app shell hides the sidebar / chat chrome.
      monitorMode: this.getMonitorFromURL(),
      page: null,
      directBlocks: [], // Blocks that belong directly to this page
      referencedBlocks: [], // Blocks from other pages that reference this page
      embeddedViews: [], // SavedView widgets pinned to this page (PageEmbeddedView)
      schedulePopoverOpen: false,
      schedulePopoverBlock: null,
      schedulePopoverInitialDate: "",
      schedulePopoverInitialDueTime: "",
      schedulePopoverInitialReminders: [],
      // When the schedule popover is opened for a multi-select, these hold
      // the bulk context so onSchedulePopoverSave routes to the bulk path.
      schedulePopoverBulk: false,
      schedulePopoverBulkUuids: [],
      blockChatPopoverOpen: false,
      blockChatPopoverBlock: null,
      blockInfoModalOpen: false,
      blockInfoModalBlock: null,
      historyModalOpen: false,
      historyModalBlock: null,
      loading: false,
      error: null,
      // Page title editing
      isEditingTitle: false,
      newTitle: "",
      // Page menu
      showPageMenu: false,
      // Sort menu for the page's top-level blocks. "manual" preserves
      // the user-managed `order`; other modes sort displayBlocks (the
      // computed) without touching the persisted order. The selected
      // mode is restored per-page from localStorage in loadPage().
      showPageSortMenu: false,
      sortMode: "manual",
      // Date selector for daily pages
      selectedDate: null,
      // Track blocks being deleted to prevent save conflicts
      deletingBlocks: new Set(),
      isNavigating: false,
      isIndentingOrOutdenting: false,
      lastEditingBlockUuid: null,
      // True only between a real window blur and the matching focus.
      // Mobile browsers fire spurious "focus" on the window when the
      // soft keyboard dismisses (e.g. tapping a bullet to toggle
      // status), and without this guard the focus handler would
      // re-enter editing on `lastEditingBlockUuid` — yanking scroll
      // back to that (often unrelated) block.
      windowWasBlurred: false,
      // Block selection (Cmd+A escalation)
      selectionAnchorUuid: null,
      selectionLevel: 0,
      selectedBlockUuids: new Set(),
      // Multi-select mode: opt-in via the page's ⋮ menu. When on, plain
      // clicks on a block toggle it in/out of the selection instead of
      // entering edit mode, and a sticky toolbar shows bulk actions.
      selectionMode: false,
      // Page sharing modal state. shareSavingMode tracks the mode that's
      // currently being persisted so we can show a per-row spinner without
      // disabling the whole modal.
      shareModalOpen: false,
      shareSavingMode: null,
      shareLinkCopied: false,
      // Block drag-and-drop (issue #133 follow-up). blockDrag holds the
      // dragged uuid set while a drag is live; blockDropTarget is
      // {uuid, zone} for the row under the pointer, where zone is
      // 'before' | 'after' (sibling insert) or 'child' (nest under).
      blockDrag: null,
      blockDropTarget: null,
    };
  },

  computed: {
    isDaily() {
      return this.page?.page_type === "daily";
    },

    // Prev/next daily navigation (issue #133). Real <a> hrefs so
    // middle/cmd-click opens the adjacent day in a new tab; plain
    // clicks ride the default navigation since the app routes with
    // hard page loads anyway. The backend materializes missing
    // dailies on load, so any target date is valid.
    prevDayUrl() {
      if (!this.isDaily || !this.page?.date) return null;
      return `/knowledge/page/${this.shiftDateString(this.page.date, -1)}/`;
    },

    nextDayUrl() {
      if (!this.isDaily || !this.page?.date) return null;
      return `/knowledge/page/${this.shiftDateString(this.page.date, 1)}/`;
    },

    // Day of week for the daily page (issue #196). <input type="date">
    // renders the numeric date only, so paging back through dailies gives
    // no sense of which weekday you're looking at. Parsed as a local date
    // (not Date.parse of the bare string, which is UTC) so the weekday
    // matches the user's calendar day.
    dailyWeekday() {
      if (!this.isDaily || !this.page?.date) return "";
      const [year, month, day] = this.page.date.split("-").map(Number);
      const date = new Date(year, month - 1, day);
      if (Number.isNaN(date.getTime())) return "";
      return date.toLocaleDateString(undefined, { weekday: "long" });
    },

    isWhiteboard() {
      return this.page?.page_type === "whiteboard";
    },

    pageTitle() {
      return this.page?.title || "untitled page";
    },

    totalDirectBlocks() {
      return this.directBlocks.length;
    },

    // Display-only sort of the page's top-level blocks. Returns a new
    // array (so we never mutate directBlocks) keyed by the active
    // sortMode. Falls back to directBlocks for "manual" so the v-for
    // reference stays identity-stable in the common case. Nulls
    // always sort last regardless of direction (a block with no
    // due date shouldn't pop to the top when listing
    // scheduled · latest). Manual `order` is used as the
    // stable tiebreaker so equal keys preserve their curated layout.
    displayBlocks() {
      if (this.sortMode === "manual" || this.directBlocks.length <= 1) {
        return this.directBlocks;
      }
      const cmpNullsLast = (a, b) => {
        if (a === b) return 0;
        if (a == null) return 1;
        if (b == null) return -1;
        return a < b ? -1 : a > b ? 1 : 0;
      };
      const byOrder = (a, b) => (a.order || 0) - (b.order || 0);
      const mode = this.sortMode;
      const compare = (a, b) => {
        switch (mode) {
          case "created-asc":
            return cmpNullsLast(a.created_at, b.created_at);
          case "created-desc":
            return cmpNullsLast(b.created_at, a.created_at);
          case "updated-asc":
            return cmpNullsLast(a.modified_at, b.modified_at);
          case "updated-desc":
            return cmpNullsLast(b.modified_at, a.modified_at);
          case "scheduled-asc":
            return cmpNullsLast(a.due_date, b.due_date);
          case "scheduled-desc": {
            if (a.due_date == null && b.due_date == null) return 0;
            if (a.due_date == null) return 1;
            if (b.due_date == null) return -1;
            return cmpNullsLast(b.due_date, a.due_date);
          }
          case "type": {
            const t = cmpNullsLast(a.block_type, b.block_type);
            if (t !== 0) return t;
            const ac = (a.content || "").toLowerCase();
            const bc = (b.content || "").toLowerCase();
            return cmpNullsLast(ac, bc);
          }
          default:
            return 0;
        }
      };
      return [...this.directBlocks].sort(
        (a, b) => compare(a, b) || byOrder(a, b)
      );
    },

    sortLabel() {
      return PAGE_SORT_LABELS[this.sortMode] || "manual order";
    },

    isSortActive() {
      return this.sortMode !== "manual";
    },

    pageSortOptions() {
      return PAGE_SORT_OPTIONS;
    },

    totalReferencedBlocks() {
      return this.referencedBlocks.length;
    },

    hasReferencedBlocks() {
      return this.referencedBlocks.length > 0;
    },

    selectedBlockCount() {
      return this.selectedBlockUuids.size;
    },

    // Surfaces the bulk-action toolbar either when the user has explicitly
    // entered selection mode (page menu -> "select multiple"), or as soon
    // as an ad-hoc shift/cmd-click selection has 2+ blocks in it.
    showSelectionToolbar() {
      return this.selectionMode || this.selectedBlockCount >= 2;
    },

    // Sharing is meaningful for regular pages only. Daily notes and
    // whiteboards are intentionally excluded — sharing a moving date or a
    // tldraw snapshot has different UX considerations we can revisit later.
    canShare() {
      return this.page?.page_type === "page";
    },

    shareMode() {
      return this.page?.share_mode || "private";
    },

    isShared() {
      return this.shareMode !== "private" && !!this.page?.share_token;
    },

    isFavorited() {
      return !!this.page?.favorited;
    },

    isTemplate() {
      return this.page?.page_type === "template";
    },

    shareUrl() {
      if (!this.page?.share_token) return "";
      return `${window.location.origin}/knowledge/share/${this.page.share_token}/`;
    },
  },

  async mounted() {
    // Add document click handler for closing menus
    document.addEventListener("click", this.handleDocumentClick);
    // Restore focus when window/tab regains focus. The matching blur
    // listener gates handleWindowFocus so it only restores editing
    // after a real desktop tab/window switch, not after a mobile
    // keyboard dismiss (which fires "focus" without a preceding blur).
    window.addEventListener("blur", this.handleWindowBlur);
    window.addEventListener("focus", this.handleWindowFocus);
    // Global keydown for Escape to close page menus
    document.addEventListener("keydown", this.handlePageGlobalKeydown);
    // Selection escalation and copy
    document.addEventListener("keydown", this.handleSelectionKeydown);
    document.addEventListener("copy", this.handleSelectionCopy);
    // Spotlight command: new block
    document.addEventListener(
      "spotlight:new-block",
      this.handleSpotlightNewBlock
    );
    // Spotlight commands: bulk actions on the current selection
    document.addEventListener(
      "spotlight:bulk-delete",
      this.handleBulkDeleteSelected
    );
    document.addEventListener(
      "spotlight:bulk-move-to-today",
      this.handleBulkMoveSelectedToToday
    );
    // Re-enter editing after the AI chat panel closes (restores block focus).
    document.addEventListener(
      "resume-block-editing",
      this.handleResumeBlockEditing
    );
    // AI chat write tools dispatch this when they touch a page; reload
    // silently if it's the page we're viewing so the user sees the new
    // state without refreshing.
    window.addEventListener(
      "brainspread:notes-modified",
      this.handleNotesModified
    );
    // Embed cards fire this when the user clicks "archive". Archiving is
    // opt-in - we don't capture on paste/drop/save, only on request.
    document.addEventListener(
      "brainspread:request-archive",
      this.handleRequestArchive
    );
    // An embed (or any other surface) toggled / scheduled / deleted a
    // block we might also be rendering in the page tree. Refresh so the
    // page copy reflects the change — embeds already sync via this same
    // event, but the page itself wasn't listening.
    document.addEventListener(
      "brainspread:block-changed",
      this.handleBlockChanged
    );
    // When a same-page deep link fires (e.g. spotlight block result on
    // the current page), the URL hash changes without a reload. Listen
    // so we still scroll the matching block into view.
    window.addEventListener("hashchange", this.scrollToHashBlock);
    // A home-screen / PWA session can sit backgrounded across midnight.
    // The root route means "today", so re-resolve the date when the tab
    // comes back rather than showing yesterday's note. `pageshow` covers
    // a bfcache restore, which doesn't always fire visibilitychange.
    document.addEventListener("visibilitychange", this.handleResume);
    window.addEventListener("pageshow", this.handleResume);
    // ...and a tab that simply stays open and visible across midnight
    // never fires either event. Outside monitor mode nothing else polls,
    // so watch the clock directly. This is a date-string compare — it
    // costs a request only on the tick where the day actually changes.
    if (!this.monitorMode && this.isRootRoute()) {
      this._dayWatchTimer = setInterval(() => this.rollOverToToday(), 60000);
    }
    // Monitor mode: poll for fresh data. The interval is configurable
    // via ?refresh=<seconds> (min 2, default 5). The body class lets
    // app-level CSS strip interactive chrome without threading a prop
    // through every component.
    if (this.monitorMode) {
      document.body.classList.add("monitor-mode");
      // Follow "today" across midnight only when the display was opened
      // on today's daily note — a deliberately pinned past date stays.
      this._monitorFollowsToday =
        !!this.currentDate && this.currentDate === this.localDateString();
      const params = new URLSearchParams(window.location.search);
      const refresh = parseInt(params.get("refresh"), 10);
      const seconds = Number.isFinite(refresh) && refresh >= 2 ? refresh : 5;
      this._monitorTimer = setInterval(
        () => this.monitorTick(),
        seconds * 1000
      );
    }
    // beforeunload is the last point the textarea still has focus on
    // desktop; iOS skips it, so pagehide backs it up.
    window.addEventListener("beforeunload", this.rememberEditingForReload);
    window.addEventListener("pagehide", this.rememberEditingForReload);
    // Load page data
    await this.loadPage();
    this.restoreEditingAfterReload();
  },

  beforeUnmount() {
    window.removeEventListener("beforeunload", this.rememberEditingForReload);
    window.removeEventListener("pagehide", this.rememberEditingForReload);
    this.cancelMoveTouch();
    // Clean up event listeners
    document.removeEventListener("click", this.handleDocumentClick);
    window.removeEventListener("blur", this.handleWindowBlur);
    window.removeEventListener("focus", this.handleWindowFocus);
    document.removeEventListener("keydown", this.handlePageGlobalKeydown);
    document.removeEventListener("keydown", this.handleSelectionKeydown);
    document.removeEventListener("copy", this.handleSelectionCopy);
    document.removeEventListener(
      "spotlight:new-block",
      this.handleSpotlightNewBlock
    );
    document.removeEventListener(
      "spotlight:bulk-delete",
      this.handleBulkDeleteSelected
    );
    document.removeEventListener(
      "spotlight:bulk-move-to-today",
      this.handleBulkMoveSelectedToToday
    );
    document.removeEventListener(
      "resume-block-editing",
      this.handleResumeBlockEditing
    );
    window.removeEventListener("hashchange", this.scrollToHashBlock);
    document.removeEventListener("visibilitychange", this.handleResume);
    window.removeEventListener("pageshow", this.handleResume);
    window.removeEventListener(
      "brainspread:notes-modified",
      this.handleNotesModified
    );
    document.removeEventListener(
      "brainspread:request-archive",
      this.handleRequestArchive
    );
    document.removeEventListener(
      "brainspread:block-changed",
      this.handleBlockChanged
    );
    if (this._blockChangedTimer) {
      clearTimeout(this._blockChangedTimer);
      this._blockChangedTimer = null;
    }
    if (this._monitorTimer) {
      clearInterval(this._monitorTimer);
      this._monitorTimer = null;
    }
    if (this._dayWatchTimer) {
      clearInterval(this._dayWatchTimer);
      this._dayWatchTimer = null;
    }
    document.body.classList.remove("monitor-mode");
  },

  methods: {
    getSlugFromURL() {
      const pathParts = window.location.pathname.split("/");
      const pageIndex = pathParts.indexOf("page");
      if (pageIndex !== -1 && pathParts[pageIndex + 1]) {
        return decodeURIComponent(pathParts[pageIndex + 1]);
      }
      return null;
    },

    getDateFromURL() {
      const slug = this.getSlugFromURL();
      if (slug && /^\d{4}-\d{2}-\d{2}$/.test(slug)) {
        return slug;
      }
      return null;
    },

    isRootRoute() {
      // /knowledge/ itself — no page slug in the path. This is the
      // "today" route; see currentDate in data().
      return window.location.pathname.replace(/\/+$/, "") === "/knowledge";
    },

    getRootRouteDate() {
      return this.isRootRoute() ? this.localDateString() : null;
    },

    // True while the user is typing in a block on this page. Silent
    // reloads bail on this rather than clobbering an in-progress edit.
    isEditingBlockOnPage() {
      const active = document.activeElement;
      return !!(
        active &&
        active.tagName === "TEXTAREA" &&
        this.$el &&
        this.$el.contains(active)
      );
    },

    getMonitorFromURL() {
      return new URLSearchParams(window.location.search).get("monitor") === "1";
    },

    localDateString() {
      const now = new Date();
      return (
        now.getFullYear() +
        "-" +
        String(now.getMonth() + 1).padStart(2, "0") +
        "-" +
        String(now.getDate()).padStart(2, "0")
      );
    },

    handleResume() {
      if (document.hidden) return;
      this.rollOverToToday();
    },

    // Move the view to today's daily note when the calendar day has
    // changed under a long-lived session. Only the root route follows
    // the date this way — a URL naming a specific day stays put.
    rollOverToToday() {
      if (!this.isRootRoute()) return;
      const today = this.localDateString();
      if (this.currentDate === today) return;
      // Never yank the page out from under an in-progress edit. The day
      // watcher keeps ticking, so the roll lands once they finish.
      if (this.isEditingBlockOnPage()) return;
      this.currentDate = today;
      // The selection points at yesterday's blocks, and the bulk actions
      // send those uuids as-is — clear it rather than let a bulk delete
      // reach blocks that are no longer on screen. Same for the
      // restore-editing target handleWindowFocus reads.
      this.clearBlockSelection();
      this.lastEditingBlockUuid = null;
      this.loadPage({ silent: true });
      // The day changed without a navigation, so anything else showing
      // "today" (the left nav's day glyph and recent-dailies list) has
      // no other way to find out.
      document.dispatchEvent(new CustomEvent("brainspread:day-rolled-over"));
    },

    monitorTick() {
      // Don't burn requests while nobody can see the screen.
      if (document.hidden) return;
      if (this._monitorFollowsToday) {
        const today = this.localDateString();
        if (this.currentDate && today !== this.currentDate) {
          // Midnight rolled over. On the root route the URL already
          // means "today", so swap the date in place; a dated URL has
          // to navigate, keeping ?monitor=1 (and any refresh override).
          if (this.isRootRoute()) {
            this.rollOverToToday();
            // The embeds poll off this same tick; without their poke
            // here they'd render yesterday's results for one interval.
            document.dispatchEvent(
              new CustomEvent("brainspread:refresh-embeds")
            );
            return;
          }
          window.location.href = `/knowledge/page/${today}/${window.location.search}`;
          return;
        }
      }
      this.loadPage({ silent: true });
      // Saved-view embeds own their query results — poking them here is
      // what keeps a todo toggled elsewhere live inside an embed on the
      // display (see QueryEmbedBlock's refresh-embeds listener).
      document.dispatchEvent(new CustomEvent("brainspread:refresh-embeds"));
    },

    enterMonitorMode() {
      const url = new URL(window.location.href);
      url.searchParams.set("monitor", "1");
      window.location.href = url.toString();
    },

    exitMonitorMode() {
      const url = new URL(window.location.href);
      url.searchParams.delete("monitor");
      url.searchParams.delete("refresh");
      window.location.href = url.toString();
    },

    // Build a real anchor href for jumping to another page (and
    // optionally a specific block on that page). Block-level deep
    // links use a `#block-<uuid>` fragment which the target page
    // scrolls to after load — see `scrollToHashBlock`.
    pageBlockHref(slug, blockUuid) {
      if (!slug) return "#";
      const base = `/knowledge/page/${encodeURIComponent(slug)}/`;
      return blockUuid ? `${base}#block-${blockUuid}` : base;
    },

    // Copy an absolute deep link to the block to the user's
    // clipboard. Uses `block.page_slug` when present (referenced
    // blocks set it via `include_page_context=True`) and falls back
    // to the current page's slug for direct blocks.
    // Mirrors the share-link clipboard fallback so non-secure
    // contexts (private network IPs, http://) still work.
    async copyBlockLink(block) {
      const slug = block.page_slug || this.page?.slug;
      if (!slug) {
        this.$parent?.addToast?.("could not build block link", "error");
        return;
      }
      const url = `${window.location.origin}${this.pageBlockHref(slug, block.uuid)}`;

      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(url);
          this.$parent?.addToast?.("block link copied", "success");
          return;
        }
      } catch (error) {
        console.warn("clipboard API failed, falling back:", error);
      }

      // execCommand fallback: stage the URL in a hidden textarea,
      // select it, and copy. Cleaner than asking the user to copy by
      // hand on http:// staging deploys.
      try {
        const ta = document.createElement("textarea");
        ta.value = url;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (!ok) throw new Error("execCommand returned false");
        this.$parent?.addToast?.("block link copied", "success");
      } catch (error) {
        console.error("failed to copy block link:", error);
        this.$parent?.addToast?.("could not copy block link", "error");
      }
    },

    // Read `#block-<uuid>` from the current URL and scroll the
    // matching block into view, if any. Looks up the block via the
    // existing `data-block-uuid` attribute the BlockComponent already
    // renders, so this works for direct and referenced blocks
    // without extra plumbing. Skips silently when the
    // fragment is missing or the block didn't render (e.g. the link
    // is stale because the block was deleted or moved). Tracks the
    // last fragment we scrolled to so silent reloads (AI chat,
    // schedule edits) don't keep re-scrolling on every refresh.
    scrollToHashBlock() {
      const hash = window.location.hash || "";
      const match = hash.match(/^#block-([0-9a-fA-F-]+)$/);
      if (!match) return;
      if (this._lastScrolledHash === hash) return;
      const uuid = match[1];
      const el = document.querySelector(`[data-block-uuid="${uuid}"]`);
      if (!el) return;
      this._lastScrolledHash = hash;
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    },

    handleNotesModified(event) {
      // AI chat edited blocks / pages. Reload silently if the affected set
      // includes this page. Debounce so bursts of tool calls (common with
      // auto-approve) only trigger one reload.
      if (!this.page || !this.page.uuid) return;
      const pages = event?.detail?.page_uuids || [];
      if (!pages.includes(this.page.uuid)) return;
      if (this._notesModifiedTimer) {
        clearTimeout(this._notesModifiedTimer);
      }
      this._notesModifiedTimer = setTimeout(() => {
        this._notesModifiedTimer = null;
        // If the user is actively typing in a block on this page, skip
        // the reload — clobbering an in-progress edit would be worse than
        // showing stale state. They'll see the AI's changes the next time
        // they finish editing (which saves and reloads).
        if (this.isEditingBlockOnPage()) return;
        this.loadPage({ silent: true });
      }, 300);
    },

    broadcastBlockChanged(uuid) {
      // Single entry point for the page's own block-changed broadcasts.
      // Tagging the event with `source: this` lets handleBlockChanged
      // ignore our own notifications — the page already updated its tree
      // in place, so reloading from the same event would just churn.
      if (!uuid) return;
      document.dispatchEvent(
        new CustomEvent("brainspread:block-changed", {
          detail: { uuid, source: this },
        })
      );
    },

    pageHasBlock(uuid) {
      // True when `uuid` is rendered anywhere on this page — the direct
      // tree or the referenced-block tree. Used to skip reloads for
      // changes to blocks we aren't showing.
      const inTree = (blocks) =>
        this.flattenBlockTree(blocks).some((b) => b.uuid === uuid);
      return inTree(this.directBlocks) || inTree(this.referencedBlocks);
    },

    handleBlockChanged(event) {
      // Another surface (typically a saved-view embed on this page)
      // changed a block we also render. Reload silently so the page copy
      // picks up the new state — e.g. a TODO toggled to DONE in an embed
      // should also flip on the bullet list.
      const uuid = event?.detail?.uuid;
      if (!uuid) return;
      // Our own broadcast — the mutating method already patched the tree.
      if (event.detail.source === this) return;
      if (!this.page || !this.pageHasBlock(uuid)) return;
      // Debounce + active-edit guard, mirroring handleNotesModified: skip
      // the reload while the user is typing in a block on this page so we
      // don't clobber an in-progress edit.
      if (this._blockChangedTimer) clearTimeout(this._blockChangedTimer);
      this._blockChangedTimer = setTimeout(() => {
        this._blockChangedTimer = null;
        if (this.isEditingBlockOnPage()) return;
        this.loadPage({ silent: true });
      }, 300);
    },

    async loadPage({ silent = false } = {}) {
      if (!silent) this.loading = true;
      this.error = null;

      try {
        let result;

        // Use unified page loading - all pages go through the same API
        if (this.currentDate) {
          result = await window.apiService.getPageWithBlocks(
            null,
            this.currentDate
          );
        } else {
          result = await window.apiService.getPageWithBlocks(
            null,
            null,
            this.pageSlug
          );
        }

        if (result.success) {
          this.page = result.data.page;
          this.hydrateSortMode();
          this.directBlocks = this.setupParentReferences(
            result.data.direct_blocks || []
          );
          this.referencedBlocks = this.setupParentReferences(
            result.data.referenced_blocks || []
          );
          this.embeddedViews = result.data.embedded_views || [];
          this.$emit("page-loaded", this.page);
          // Flatten the block tree for consumers (e.g. ChatPanel's
          // ctx picker) that want a single list of every block on
          // the page, not just the root level.
          this.$emit(
            "visible-blocks-changed",
            this.flattenBlockTree(this.directBlocks)
          );
        } else {
          this.error = "failed to load page";
        }

        if (this.page) {
          this.newTitle = this.page.title || "";
          this.initializeDateSelector();
        }

        // If the URL carries a `#block-<uuid>` fragment (e.g. the
        // user followed a Discord reminder or a deep link), wait
        // for the freshly-loaded blocks to render and then scroll
        // that block into view. Done after every loadPage, not just
        // mount, so silent reloads from the AI chat don't clobber
        // the deep-link target either.
        this.$nextTick(() => this.scrollToHashBlock());
      } catch (error) {
        console.error("failed to load page:", error);
        this.error = "failed to load page. does it exist?";
      } finally {
        this.loading = false;
      }
    },

    setupParentReferences(blocks, parent = null) {
      return blocks.map((blockData) => {
        const block = {
          ...blockData,
          parent: parent,
          children: [],
          // Server-confirmed content baseline for the optimistic-
          // concurrency check — updated on every successful content
          // save, sent as expected_content so a stale tab gets a 409
          // instead of clobbering another session's edit.
          _baseContent: blockData.content,
        };

        if (blockData.children && blockData.children.length > 0) {
          block.children = this.setupParentReferences(
            blockData.children,
            block
          );
        }

        return block;
      });
    },

    flattenBlockTree(blocks) {
      // Pre-order walk: root first, then its descendants, then the
      // next sibling. ChatPanel's ctx picker uses this list so users
      // can attach a deeply-nested block to context without first
      // expanding it on the page.
      const out = [];
      const walk = (items) => {
        for (const block of items || []) {
          out.push(block);
          if (block.children && block.children.length) {
            walk(block.children);
          }
        }
      };
      walk(blocks);
      return out;
    },

    async createBlock(
      content = "",
      parent = null,
      order = null,
      autoFocus = true
    ) {
      if (!this.page || this.monitorMode) return;

      try {
        const blockOrder = order !== null ? order : this.getNextOrder(parent);
        const result = await window.apiService.createBlock({
          page: this.page.uuid,
          content: content,
          parent: parent?.uuid ?? null,
          block_type: "bullet",
          content_type: "text",
          order: blockOrder,
        });

        if (result.success) {
          const newBlock = {
            uuid: result.data.uuid || `temp-${Date.now()}`,
            content: result.data.content || content,
            _baseContent: result.data.content ?? content ?? "",
            content_type: result.data.content_type || "text",
            block_type: result.data.block_type || "bullet",
            order: result.data.order || blockOrder,
            parent: parent,
            children: [],
            isEditing: false,
            collapsed: result.data.collapsed || false,
            properties: result.data.properties || {},
            media_url: result.data.media_url || "",
            media_metadata: result.data.media_metadata || {},
            // Hashtags in the initial content are resolved server-side,
            // so adopt the tag pages the save came back with. Without
            // this the block has no `tags` until the next loadPage(),
            // and every surface keyed off them (the move picker's
            // tag-first suggestions) silently sees an untagged block.
            tags: result.data.tags || [],
          };

          if (parent) {
            if (!parent.children) parent.children = [];
            parent.children.push(newBlock);
            parent.children.sort((a, b) => a.order - b.order);
          } else {
            this.directBlocks.push(newBlock);
            this.directBlocks.sort((a, b) => a.order - b.order);
          }

          if (autoFocus) {
            newBlock.isEditing = true;
            this.$nextTick(() => {
              this.$nextTick(() => {
                const textarea = document.querySelector(
                  `[data-block-uuid="${newBlock.uuid}"] textarea`
                );
                if (textarea) {
                  textarea.focus();
                  textarea.setSelectionRange(
                    textarea.value.length,
                    textarea.value.length
                  );
                }
              });
            });
          }
        }

        return result;
      } catch (error) {
        console.error("failed to create block:", error);
        this.toastBlockError(error, "failed to create block");
        return { success: false };
      }
    },

    async setBlockProperties(block, partial) {
      if (this.monitorMode) return;
      // Shallow-merge `partial` into the block's existing properties
      // (so toggling one flag doesn't drop the others) and persist.
      // Pass a key with `null` to clear it — useful for "reset size"
      // and similar opt-outs.
      const merged = { ...(block.properties || {}), ...partial };
      Object.keys(merged).forEach((key) => {
        if (merged[key] === null || merged[key] === undefined) {
          delete merged[key];
        }
      });
      try {
        const result = await window.apiService.updateBlock(block.uuid, {
          properties: merged,
        });
        if (result.success) {
          block.properties = merged;
        } else {
          console.error("failed to update block properties:", result.errors);
        }
      } catch (error) {
        console.error("failed to update block properties:", error);
      }
    },

    async updateBlock(block, newContent, skipReload = false) {
      // Monitor mode is strictly read-only — never write from a display.
      if (this.monitorMode) return;
      // Unchanged content → nothing to save. Besides skipping a useless
      // PUT on every blur, this guarantees a block the user didn't touch
      // in this tab can never raise a conflict dialog.
      if (
        block._baseContent !== undefined &&
        newContent === block._baseContent
      ) {
        block.content = newContent;
        if (!skipReload) {
          await this.loadPage();
        }
        return;
      }
      try {
        const payload = {
          content: newContent,
          parent: block.parent ? block.parent.uuid : null,
        };
        // Opt in to the server-side conflict check with the content this
        // tab last saw from the server. JSON.stringify drops undefined,
        // so blocks without a baseline degrade to last-write-wins.
        if (block._baseContent !== undefined) {
          payload.expected_content = block._baseContent;
        }
        const result = await window.apiService.updateBlock(block.uuid, payload);

        if (result.success) {
          block.saveError = null;
          // Adopt the server's content: token expansion ({{today}} and
          // friends, issue #140) means what got saved can differ from
          // what was typed, and the display should show the frozen
          // values immediately.
          const savedContent =
            result.data && result.data.content !== undefined
              ? result.data.content
              : newContent;
          block.content = savedContent;
          block._baseContent = savedContent;
          if (result.data && result.data.block_type) {
            block.block_type = result.data.block_type;
            // A content prefix (e.g. typing "DONE ") can flip the type
            // to/from a terminal state; mirror the server's completed_at
            // so the block-info modal stays accurate without a reload.
            block.completed_at = result.data.completed_at;
          }
          // Editing content adds and removes hashtags, so the tag pages
          // the server just re-synced are the only accurate set. Mirror
          // them the way persistEmbedContent already does, or the move
          // picker keeps suggesting the pre-edit tags.
          if (result.data && Array.isArray(result.data.tags)) {
            block.tags = result.data.tags;
          }
          // Inline URL detection on save: if the user typed (or pasted
          // without the paste handler firing, e.g. mobile) a bare URL,
          // promote the block to an embed so the card renders. Archiving
          // is opt-in via the card's "archive" button.
          const trimmed = (newContent || "").trim();
          if (this.isBareUrl(trimmed) && block.content_type !== "embed") {
            block.content_type = "embed";
            block.media_url = trimmed;
            // Persist the embed flag so re-renders don't regress; don't
            // await - we don't want to block the caller's flow (e.g. Enter
            // to create next block).
            window.apiService
              .updateBlock(block.uuid, {
                content_type: "embed",
                media_url: trimmed,
              })
              .catch((err) => console.error("embed flag save failed", err));
          }
          if (!skipReload) {
            await this.loadPage();
          }
        }
      } catch (error) {
        if (error && error.status === 409) {
          // Another session saved this block after we loaded it. Nothing
          // was written — hand both versions to the user.
          await this.resolveBlockConflict(
            block,
            newContent,
            error.payload && error.payload.data ? error.payload.data : null
          );
          return;
        }
        console.error("failed to update block:", error);
        // A 400 is a fixable authoring error (unknown {{token}}, broken
        // {{count:}} query, validation) — pin it under the block and
        // keep editing so the guidance stays visible while the user
        // corrects the text. A toast is missable and gone by the time
        // they look back at their content. Other failures still toast.
        if (
          error &&
          error.status === 400 &&
          error.message &&
          error.message !== "Request failed"
        ) {
          block.saveError = error.message;
          block.isEditing = true;
        } else {
          this.toastBlockError(error, "failed to update block");
        }
      }
    },

    async resolveBlockConflict(block, localContent, serverData) {
      const serverContent = serverData ? serverData.content : null;
      const choice = await window.appModals.choose({
        title: "this block changed elsewhere",
        message:
          "another tab, device, or the AI saved a different version of this block after you loaded it. nothing has been overwritten yet — pick what happens to your text.",
        sections: [
          { label: "your unsaved version", text: localContent || "(empty)" },
          {
            label: "currently saved version",
            text: serverContent != null ? serverContent : "(unavailable)",
          },
        ],
        options: [
          {
            value: "new-block",
            label: "keep both",
            description:
              "save your text as a new block below; the saved version stays here",
            kind: "primary",
          },
          {
            value: "mine",
            label: "use mine",
            description: "overwrite the saved version with your text",
          },
          {
            value: "theirs",
            label: "use theirs",
            description: "discard your text and keep the saved version",
            kind: "danger",
          },
        ],
        cancelLabel: "decide later",
      });

      const takeServerVersion = () => {
        if (serverContent == null) return;
        block.content = serverContent;
        block._baseContent = serverContent;
        if (serverData.block_type) block.block_type = serverData.block_type;
      };

      if (choice === "mine") {
        try {
          const payload = {
            content: localContent,
            parent: block.parent ? block.parent.uuid : null,
          };
          // Re-arm the check against the version we just showed, so a
          // save landing while the dialog was open re-prompts instead of
          // clobbering silently.
          if (serverContent != null) {
            payload.expected_content = serverContent;
          }
          const result = await window.apiService.updateBlock(
            block.uuid,
            payload
          );
          if (result.success) {
            block.content = localContent;
            block._baseContent =
              result.data && result.data.content !== undefined
                ? result.data.content
                : localContent;
            await this.loadPage({ silent: true });
          }
        } catch (error) {
          if (error && error.status === 409) {
            await this.resolveBlockConflict(
              block,
              localContent,
              error.payload && error.payload.data ? error.payload.data : null
            );
            return;
          }
          console.error("failed to overwrite conflicted block:", error);
          this.emitToast("failed to save block", "error");
        }
      } else if (choice === "new-block") {
        try {
          // The saved version keeps this block; the local text becomes a
          // sibling right below it, on the block's own page (which for a
          // linked reference isn't the page being viewed).
          takeServerVersion();
          const result = await window.apiService.createBlock({
            page:
              (serverData && serverData.page_uuid) ||
              block.page_uuid ||
              this.page.uuid,
            content: localContent,
            parent: block.parent ? block.parent.uuid : null,
            block_type: "bullet",
            content_type: "text",
            order: (block.order ?? 0) + 1,
          });
          if (!result.success) throw new Error("create block failed");
          await this.loadPage({ silent: true });
        } catch (error) {
          console.error("failed to save conflict copy as new block:", error);
          this.emitToast("failed to save your text as a new block", "error");
        }
      } else if (choice === "theirs") {
        takeServerVersion();
        await this.loadPage({ silent: true });
      } else {
        // Dismissed — leave the local text in the block, unsaved. The
        // next blur re-raises the conflict.
        this.emitToast(
          "not saved — this block still holds your unsaved text",
          "info"
        );
      }
    },

    // ---- Embedded views (PageEmbeddedView) -------------------------
    // Pinned above the bullet area; managed via /api/embeds/. Delete /
    // collapse / move-up / move-down are passed down to QueryEmbedBlock
    // via the matching prop names.

    async deleteEmbed(embed) {
      const confirmed = await window.appModals.confirm({
        title: "remove embed?",
        message:
          "the saved view itself stays — only this page's reference to it is removed.",
        confirmLabel: "remove",
        destructive: true,
      });
      if (!confirmed) return;
      try {
        const r = await window.apiService.deletePageEmbeddedView(embed.uuid);
        if (r && r.success) {
          this.embeddedViews = this.embeddedViews.filter(
            (e) => e.uuid !== embed.uuid
          );
        } else {
          console.error("delete embed failed:", r && r.errors);
        }
      } catch (err) {
        console.error("delete embed failed:", err);
      }
    },

    async toggleEmbedCollapsed(embed) {
      const next = !embed.collapsed;
      // Optimistic: flip locally so the UI reacts immediately, then
      // roll back if the API rejects.
      const idx = this.embeddedViews.findIndex((e) => e.uuid === embed.uuid);
      if (idx === -1) return;
      this.embeddedViews[idx] = { ...embed, collapsed: next };
      try {
        const r = await window.apiService.updatePageEmbeddedView(embed.uuid, {
          collapsed: next,
        });
        if (!r || !r.success) {
          this.embeddedViews[idx] = embed; // rollback
        }
      } catch (err) {
        console.error("toggle embed collapsed failed:", err);
        this.embeddedViews[idx] = embed; // rollback
      }
    },

    async setEmbedColor(embed, color) {
      // Same optimistic-update shape as toggleEmbedCollapsed.
      const idx = this.embeddedViews.findIndex((e) => e.uuid === embed.uuid);
      if (idx === -1) return;
      this.embeddedViews[idx] = { ...embed, color };
      try {
        const r = await window.apiService.updatePageEmbeddedView(embed.uuid, {
          color,
        });
        if (!r || !r.success) {
          this.embeddedViews[idx] = embed; // rollback
        }
      } catch (err) {
        console.error("set embed color failed:", err);
        this.embeddedViews[idx] = embed; // rollback
      }
    },

    async moveEmbedUp(embed) {
      const idx = this.embeddedViews.findIndex((e) => e.uuid === embed.uuid);
      if (idx <= 0) return;
      await this._swapEmbeds(idx, idx - 1);
    },

    async moveEmbedDown(embed) {
      const idx = this.embeddedViews.findIndex((e) => e.uuid === embed.uuid);
      if (idx === -1 || idx >= this.embeddedViews.length - 1) return;
      await this._swapEmbeds(idx, idx + 1);
    },

    async _swapEmbeds(i, j) {
      // Swap optimistically, then persist via bulk reorder. The bulk
      // endpoint accepts a list of uuids in display order, which is
      // simpler than two single-embed updates and avoids interleaving.
      if (!this.page) return;
      const next = this.embeddedViews.slice();
      [next[i], next[j]] = [next[j], next[i]];
      const previous = this.embeddedViews;
      this.embeddedViews = next;
      try {
        const r = await window.apiService.reorderPageEmbeddedViews(
          this.page.uuid,
          next.map((e) => e.uuid)
        );
        if (!r || !r.success) {
          this.embeddedViews = previous;
        } else if (r.data && r.data.embeds) {
          this.embeddedViews = r.data.embeds;
        }
      } catch (err) {
        console.error("reorder embeds failed:", err);
        this.embeddedViews = previous;
      }
    },

    async deleteBlock(block) {
      if (this.monitorMode) return;
      // Mark the block as being deleted BEFORE we open the confirm
      // dialog. The same guard mattered for the native confirm() — it
      // dismissed the soft keyboard on mobile and blurred the active
      // textarea, racing stopEditing → updateBlock against the delete.
      // The Vue dialog doesn't blur, but keeping the guard costs
      // nothing and keeps any future re-entry from racing.
      this.deletingBlocks.add(block.uuid);

      const confirmed = await window.appModals.confirm({
        title: "delete block?",
        message:
          "this will also delete any child blocks. You can restore it from Trash within 30 days.",
        confirmLabel: "delete",
        destructive: true,
      });

      if (!confirmed) {
        // Drop the guard on the same delayed timer the success path
        // uses, so any blur-triggered stopEditing already in flight
        // still sees it.
        setTimeout(() => {
          this.deletingBlocks.delete(block.uuid);
        }, 100);
        return;
      }

      try {
        const result = await window.apiService.deleteBlock(block.uuid);
        if (result.success) {
          // Notify embeds that may still be displaying this block —
          // their saved view re-run will drop the now-gone row.
          this.broadcastBlockChanged(block.uuid);
          // The LeftNav Trash section caches its list after the first
          // expand and has no other way to know a delete just happened
          // elsewhere in the app — refetch it so a freshly-deleted block
          // actually shows up there.
          document.dispatchEvent(new CustomEvent("trash:changed"));
          // Silent: swap in the fresh tree without flashing the whole
          // page through the "Loading..." state.
          await this.loadPage({ silent: true });
        }
      } catch (error) {
        console.error("failed to delete block:", error);
        this.toastBlockError(error, "failed to delete block");
      } finally {
        // Hold the guard briefly so any in-flight blur handlers that
        // queued after the delete still see the block as "deleting".
        setTimeout(() => {
          this.deletingBlocks.delete(block.uuid);
        }, 100);
      }
    },

    async deleteEmptyBlock(block) {
      // Find the previous block to focus after deletion
      const previousBlock = this.findPreviousBlock(block);

      try {
        await this.deleteBlock(block);

        // Focus the previous block if it exists
        if (previousBlock) {
          this.$nextTick(() => {
            this.startEditing(previousBlock);
            // Position cursor at the end of the previous block
            this.$nextTick(() => {
              const textarea = document.querySelector(
                `[data-block-uuid="${previousBlock.uuid}"] textarea`
              );
              if (textarea) {
                textarea.focus();
                textarea.setSelectionRange(
                  textarea.value.length,
                  textarea.value.length
                );
              }
            });
          });
        }
      } catch (error) {
        console.error("Failed to delete empty block:", error);
      }
    },

    findPreviousBlock(currentBlock) {
      const allBlocks = this.getAllBlocks();
      const currentIndex = allBlocks.findIndex(
        (b) => b.uuid === currentBlock.uuid
      );
      return currentIndex > 0 ? allBlocks[currentIndex - 1] : null;
    },

    async toggleBlockTodo(block) {
      if (this.monitorMode) return;
      try {
        const result = await window.apiService.toggleBlockTodo(
          block.uuid,
          block.block_type
        );
        if (result.success) {
          block.block_type = result.data.block_type;
          block.content = result.data.content;
          // The toggle rewrote the content server-side — move the
          // concurrency baseline along with it.
          block._baseContent = result.data.content;
          // Keep completed_at in sync so the block-info modal shows the
          // right time without a reload: entering done/wontdo stamps it,
          // cycling back out clears it to null.
          block.completed_at = result.data.completed_at;
          this.error = null;
          // Embeds may be showing this block — let them re-run so the
          // bullet / DONE strikethrough reflects the new state without
          // a manual collapse-expand.
          this.broadcastBlockChanged(block.uuid);
        } else {
          this.emitToast(
            result.errors?.non_field_errors?.[0] || "failed to toggle todo",
            "error"
          );
        }
      } catch (error) {
        console.error("failed to toggle block todo:", error);
        this.toastBlockError(error, "failed to toggle todo. please try again.");
      }
    },

    getNextOrder(parent) {
      const siblings = parent ? parent.children : this.directBlocks;
      return siblings.length > 0
        ? Math.max(...siblings.map((b) => b.order)) + 1
        : 0;
    },

    async createBlockAfter(currentBlock) {
      const newOrder = currentBlock.order + 1;
      const siblings = currentBlock.parent
        ? currentBlock.parent.children
        : this.directBlocks;

      const blocksToShift = siblings.filter(
        (block) => block.uuid !== currentBlock.uuid && block.order >= newOrder
      );

      try {
        const reorderPayload = blocksToShift.map((block) => {
          block.order = block.order + 1;
          return { uuid: block.uuid, order: block.order };
        });

        if (reorderPayload.length > 0) {
          const result = await window.apiService.reorderBlocks(reorderPayload);
          if (!result.success) throw new Error("failed to reorder blocks");
        }

        await this.createBlock("", currentBlock.parent, newOrder);
      } catch (error) {
        console.error("failed to create block after:", error);
        this.toastBlockError(error, "failed to create block");
      }
    },

    async createBlockBefore(currentBlock) {
      const newOrder = currentBlock.order;
      const siblings = currentBlock.parent
        ? currentBlock.parent.children
        : this.directBlocks;

      const blocksToShift = siblings.filter((block) => block.order >= newOrder);

      try {
        const reorderPayload = blocksToShift.map((block) => {
          block.order = block.order + 1;
          return { uuid: block.uuid, order: block.order };
        });

        if (reorderPayload.length > 0) {
          const result = await window.apiService.reorderBlocks(reorderPayload);
          if (!result.success) throw new Error("failed to reorder blocks");
        }

        await this.createBlock("", currentBlock.parent, newOrder);
      } catch (error) {
        console.error("failed to create block before:", error);
        this.toastBlockError(error, "failed to create block");
      }
    },

    async duplicateBlock(block) {
      if (!block || this.monitorMode) return;

      try {
        const result = await window.apiService.duplicateBlock(block.uuid);
        if (!result.success) throw new Error("failed to duplicate block");

        const siblings = block.parent
          ? block.parent.children
          : this.directBlocks;
        const newOrder = block.order + 1;
        siblings.forEach((sibling) => {
          if (sibling.uuid !== block.uuid && sibling.order >= newOrder) {
            sibling.order += 1;
          }
        });

        const clone = this.setupParentReferences(
          [result.data],
          block.parent
        )[0];
        clone.isEditing = true;
        siblings.push(clone);
        siblings.sort((a, b) => a.order - b.order);

        this.$nextTick(() => {
          this.$nextTick(() => {
            const textarea = document.querySelector(
              `[data-block-uuid="${clone.uuid}"] textarea`
            );
            if (textarea) {
              textarea.focus();
              textarea.setSelectionRange(
                textarea.value.length,
                textarea.value.length
              );
            }
          });
        });
      } catch (error) {
        console.error("failed to duplicate block:", error);
        this.toastBlockError(error, "failed to duplicate block");
      }
    },

    moveBlockUp(block) {
      this.shiftBlock(block, "up");
    },

    moveBlockDown(block) {
      this.shiftBlock(block, "down");
    },

    // Alt+Shift+Up/Down. The local reorder is applied immediately so
    // moves feel instant, then the server move is queued behind any
    // in-flight ones. The server takes a relative step and renumbers
    // the whole sibling group under a lock, so repeated or overlapping
    // moves can't leave duplicate or gapped orders (issue #176).
    shiftBlock(block, direction) {
      if (this.monitorMode) return;
      const siblings = block.parent ? block.parent.children : this.directBlocks;
      const index = siblings.findIndex((b) => b.uuid === block.uuid);
      const target = direction === "up" ? index - 1 : index + 1;
      if (index < 0 || target < 0 || target >= siblings.length) return;

      siblings.splice(index, 1);
      siblings.splice(target, 0, block);
      siblings.forEach((b, i) => {
        b.order = i;
      });

      this._shiftQueueDepth = (this._shiftQueueDepth || 0) + 1;
      this._shiftQueue = (this._shiftQueue || Promise.resolve())
        .then(async () => {
          await this.updateBlock(block, block.content, true);
          const result = await window.apiService.shiftBlock(
            block.uuid,
            direction
          );
          if (!result.success) throw new Error("move failed");
          this._shiftServerOrders = result.data.siblings;
        })
        .catch((error) => {
          console.error(`failed to move block ${direction}:`, error);
          this._shiftNeedsResync = true;
          this.toastBlockError(error, `failed to move block ${direction}`);
        })
        .finally(() => {
          this._shiftQueueDepth -= 1;
          if (this._shiftQueueDepth === 0) this.settleBlockShifts();
        });
    },

    // Once the queue drains, adopt the server's numbering (it may have
    // healed duplicates the local copy still has), or reload if a move
    // failed and local state can't be trusted.
    async settleBlockShifts() {
      const serverOrders = this._shiftServerOrders;
      const needsResync = this._shiftNeedsResync;
      this._shiftServerOrders = null;
      this._shiftNeedsResync = false;
      if (needsResync) {
        await this.loadPage({ silent: true });
        return;
      }
      if (!serverOrders || serverOrders.length === 0) return;
      const orderByUuid = new Map(serverOrders.map((s) => [s.uuid, s.order]));
      const member = this.getAllBlocks().find((b) => orderByUuid.has(b.uuid));
      if (!member) return;
      const siblings = member.parent
        ? member.parent.children
        : this.directBlocks;
      siblings.forEach((b) => {
        if (orderByUuid.has(b.uuid)) b.order = orderByUuid.get(b.uuid);
      });
      siblings.sort((a, b) => a.order - b.order);
    },

    async runAutomation(block) {
      // enabled:: false pauses the schedule, not the user — but a manual
      // run of a paused automation deserves a beat of confirmation.
      const enabledProp = block.properties?.enabled;
      const isDisabled =
        enabledProp === false ||
        (typeof enabledProp === "string" &&
          ["false", "no", "0", "off"].includes(
            enabledProp.trim().toLowerCase()
          ));
      if (isDisabled) {
        const confirmed = await window.appModals.confirm({
          title: "run disabled automation?",
          message:
            "this automation is disabled (enabled:: false) and won't run on its own — run it once now?",
          confirmLabel: "run",
        });
        if (!confirmed) return;
      }
      try {
        // Save in-progress edits first so the run sees the latest spec.
        if (block.isEditing) {
          await this.updateBlock(block, block.content, true);
        }

        const result = await window.apiService.runAutomation(block.uuid);
        if (!result.success) {
          const errs = result.errors || {};
          const first = Object.values(errs).flat()[0] || "run failed";
          throw new Error(first);
        }

        const run = result.data || {};
        if (run.status === "succeeded") {
          const affected = run.result?.affected ?? 0;
          this.$parent?.addToast?.(
            `automation ran — ${affected} block${affected === 1 ? "" : "s"} affected`,
            "success"
          );
        } else if (run.status === "skipped") {
          this.$parent?.addToast?.("automation is disabled", "info");
        } else {
          this.$parent?.addToast?.(
            `automation failed: ${run.last_error || "unknown error"}`,
            "error"
          );
        }

        // The action may have moved / retyped blocks anywhere on this
        // page — refetch rather than guessing what changed.
        this.broadcastBlockChanged(block.uuid);
        await this.loadPage({ silent: true });
      } catch (error) {
        console.error("run automation failed", error);
        this.$parent?.addToast?.(
          `run automation failed: ${error.message}`,
          "error"
        );
      }
    },

    async moveBlockToToday(block) {
      try {
        // Save in-progress edits before moving
        if (block.isEditing) {
          await this.updateBlock(block, block.content, true);
        }

        const result = await window.apiService.moveBlockToDaily(block.uuid);

        if (!result.success) {
          throw new Error("move to today failed");
        }

        const targetTitle = result.data?.target_page?.title || "today";
        if (result.data?.moved) {
          this.$parent?.addToast?.(`moved block to ${targetTitle}`, "success");
        } else {
          this.$parent?.addToast?.(
            result.data?.message || "block already on today's daily",
            "info"
          );
        }

        // Let any QueryEmbedBlock on this page re-run its saved view —
        // the moved block's page_slug just changed and embeds keep
        // their own copy of the block until they refetch.
        this.broadcastBlockChanged(block.uuid);
        await this.loadPage({ silent: true });
      } catch (error) {
        console.error("failed to move block to today:", error);
        this.$parent?.addToast?.("failed to move block to today", "error");
      }
    },

    openBlockInfoModal(block) {
      this.captureSurfaceFocus(block);
      this.blockInfoModalBlock = block;
      this.blockInfoModalOpen = true;
    },

    closeBlockInfoModal() {
      this.blockInfoModalOpen = false;
      this.blockInfoModalBlock = null;
      this.resumeSurfaceFocus();
    },

    openBlockHistoryModal(block) {
      this.captureSurfaceFocus(block);
      this.historyModalBlock = block;
      this.historyModalOpen = true;
    },

    closeBlockHistoryModal() {
      this.historyModalOpen = false;
      this.historyModalBlock = null;
      this.resumeSurfaceFocus();
    },

    async onBlockHistoryRestored({ block }) {
      if (!block) return;
      this.$parent?.addToast?.("block restored", "success");
      this.broadcastBlockChanged(block.uuid);
      await this.loadPage({ silent: true });
    },

    async onSaveBlockCompletedAt({ iso }) {
      const block = this.blockInfoModalBlock;
      if (!block || !iso) return;
      try {
        const result = await window.apiService.setBlockCompletedAt(
          block.uuid,
          iso
        );
        if (result.success) {
          // Reassign so the modal (and its watcher) pick up the new
          // timestamp and drop out of edit mode.
          this.blockInfoModalBlock = {
            ...block,
            completed_at: result.data?.completed_at || iso,
          };
          this.$parent?.addToast?.("completion time updated", "success");
          this.broadcastBlockChanged(block.uuid);
          await this.loadPage({ silent: true });
        } else {
          this.$parent?.addToast?.("failed to update completion time", "error");
        }
      } catch (err) {
        console.error("setBlockCompletedAt failed:", err);
        this.$parent?.addToast?.("failed to update completion time", "error");
      }
    },

    async openMovePagePicker(block) {
      // Defer the picker UI to the shared AppModals.pickPage typeahead
      // (added for the saved-view embed flow) so we don't ship two
      // page-pickers. Open the modal, wait for a selection, then call
      // the move API for the chosen target.
      if (!window.appModals?.pickPage) {
        console.error("appModals.pickPage is not available");
        return;
      }
      // Flush a pending edit *before* reading tags, not after the picker
      // resolves. Typing "#recipes" and going straight to the menu is the
      // motivating case (issue #195), and the tags only exist once that
      // edit round-trips — sampling them first would suggest the block's
      // pre-edit tags, or none at all on a block just created.
      if (block?.isEditing) {
        await this.updateBlock(block, block.content, true);
      }
      const targetPage = await window.appModals.pickPage({
        title: "move block to page",
        placeholder: "search pages…",
        confirmLabel: "move",
        // A block's tags are the strongest signal for where it belongs —
        // "#recipes buy saffron" almost always wants the Recipes page —
        // so offer them before the generic recents list (issue #195).
        suggestedPages: window.suggestedPagesFromBlockTags([block]),
        suggestedLabel: "tagged",
      });
      if (!targetPage || !block) return;

      try {
        const result = await window.apiService.moveBlockToPage(
          block.uuid,
          targetPage.uuid
        );

        if (!result.success) {
          throw new Error(
            result.errors?.non_field_errors?.[0] || "move failed"
          );
        }

        const moved = result.data?.moved;
        const targetTitle = targetPage.title || result.data?.target_page?.title;
        if (moved) {
          this.$parent?.addToast?.(`moved block to ${targetTitle}`, "success");
        } else {
          this.$parent?.addToast?.(
            result.data?.message || `block already on ${targetTitle}`,
            "info"
          );
        }

        // See moveBlockToToday for rationale — embeds keep their own
        // copy of the block until they refetch, and the move just
        // updated page_slug on the server.
        this.broadcastBlockChanged(block.uuid);
        await this.loadPage({ silent: true });
      } catch (error) {
        console.error("failed to move block to page:", error);
        this.$parent?.addToast?.(
          `failed to move block: ${error.message || error}`,
          "error"
        );
      }
    },

    async openMoveUnderPicker(block) {
      // "Move under…": pick any block (on any page) and nest this
      // block + its subtree as that block's last child. Complements
      // openMovePagePicker, which can only drop at a page's root.
      if (!window.appModals?.pickBlock) {
        console.error("appModals.pickBlock is not available");
        return;
      }
      const target = await window.appModals.pickBlock({
        title: "move under block",
        message: "the block (and its children) will nest under the pick:",
        placeholder: "search block content…",
        confirmLabel: "move",
        excludeUuids: [block.uuid],
      });
      if (!target || !block) return;

      try {
        if (block.isEditing) {
          await this.updateBlock(block, block.content, true);
        }

        const result = await window.apiService.moveBlockToPage(
          block.uuid,
          null,
          target.uuid
        );

        if (!result.success) {
          throw new Error(
            result.errors?.non_field_errors?.[0] || "move failed"
          );
        }

        const targetTitle = result.data?.target_page?.title || "page";
        this.$parent?.addToast?.(
          result.data?.moved
            ? `moved block under "${this.truncateForToast(target.content)}" on ${targetTitle}`
            : result.data?.message || "block already there",
          result.data?.moved ? "success" : "info"
        );

        this.broadcastBlockChanged(block.uuid);
        await this.loadPage({ silent: true });
      } catch (error) {
        console.error("failed to move block under target:", error);
        this.$parent?.addToast?.(
          `failed to move block: ${error.message || error}`,
          "error"
        );
      }
    },

    truncateForToast(text, max = 40) {
      const t = (text || "").trim();
      return t.length > max ? `${t.slice(0, max)}…` : t || "(empty block)";
    },

    // ── Block drag-and-drop ─────────────────────────────────────────
    // Desktop-only (HTML5 drag events don't fire on touch; mobile has
    // the "move under…" picker instead). Dragging a block that's part
    // of the current selection moves the whole selection.

    onMoveDragStart(block, event) {
      const uuids =
        this.selectionMode && this.selectedBlockUuids.has(block.uuid)
          ? [...this.selectedBlockUuids]
          : [block.uuid];
      this.blockDrag = { uuids: new Set(uuids) };
      this.blockDropTarget = null;
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = "move";
        // Firefox refuses to start a drag with no data attached.
        event.dataTransfer.setData("text/plain", block.uuid);
      }
    },

    onMoveDragOver(block, event) {
      if (!this.blockDrag) return; // not a block drag (e.g. an OS file)
      if (this._dropForbidden(block)) {
        this.blockDropTarget = null;
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
      const rect = event.currentTarget.getBoundingClientRect();
      const ratio = (event.clientY - rect.top) / Math.max(rect.height, 1);
      const zone = ratio < 0.3 ? "before" : ratio > 0.7 ? "after" : "child";
      const current = this.blockDropTarget;
      if (!current || current.uuid !== block.uuid || current.zone !== zone) {
        this.blockDropTarget = { uuid: block.uuid, zone };
      }
    },

    async onMoveDrop(block, event) {
      if (!this.blockDrag) return;
      event.preventDefault();
      event.stopPropagation();
      const target = this.blockDropTarget;
      const forbidden = this._dropForbidden(block);
      const movers = this._draggedTopBlocks();
      this.blockDrag = null;
      this.blockDropTarget = null;
      if (forbidden || !target || target.uuid !== block.uuid || !movers.length)
        return;

      try {
        if (target.zone === "child") {
          // Nest under the target row as its last children, in order.
          for (const mover of movers) {
            const result = await window.apiService.moveBlockToPage(
              mover.uuid,
              null,
              block.uuid
            );
            if (!result.success) {
              throw new Error(
                result.errors?.non_field_errors?.[0] || "move failed"
              );
            }
          }
        } else {
          // Insert as siblings before/after the target within its
          // parent: shift the later siblings out of the way, then
          // point each mover at the freed slots.
          const parentUuid = block.parent ? block.parent.uuid : null;
          const siblings = block.parent
            ? block.parent.children
            : this.directBlocks;
          const moverUuids = new Set(movers.map((m) => m.uuid));
          const insertOrder =
            target.zone === "before" ? block.order : block.order + 1;
          const shifts = siblings
            .filter((b) => !moverUuids.has(b.uuid) && b.order >= insertOrder)
            .map((b) => ({ uuid: b.uuid, order: b.order + movers.length }));
          if (shifts.length) {
            const reorder = await window.apiService.reorderBlocks(shifts);
            if (!reorder.success) throw new Error("failed to reorder siblings");
          }
          for (let i = 0; i < movers.length; i++) {
            const result = await window.apiService.updateBlock(movers[i].uuid, {
              parent: parentUuid,
              order: insertOrder + i,
            });
            if (!result.success) throw new Error("failed to move block");
          }
        }
        this.clearBlockSelection();
        movers.forEach((m) => this.broadcastBlockChanged(m.uuid));
        await this.loadPage({ silent: true });
      } catch (error) {
        console.error("block drop failed:", error);
        this.$parent?.addToast?.(
          `failed to move: ${error.message || error}`,
          "error"
        );
        // Reload regardless — some of the writes may have landed.
        await this.loadPage({ silent: true });
      }
    },

    onMoveDragEnd() {
      this.blockDrag = null;
      this.blockDropTarget = null;
    },

    // ── Touch drag (hold the bullet) ────────────────────────────────
    // HTML5 drag events never fire on touch, so on phones a ~400ms hold
    // on the bullet picks the block up instead. It then runs through the
    // same onMoveDragOver / onMoveDrop logic as a mouse drag, with the
    // row under the finger standing in for the drag event's target.

    onMoveTouchStart(block, event) {
      if (this.monitorMode || event.touches.length !== 1) return;
      this.cancelMoveTouch();
      const touch = event.touches[0];
      // The bullet swells over the hold so you can see it's about to
      // grab, instead of guessing when the 400ms is up.
      const bullet = event.currentTarget;
      bullet?.classList?.add("block-bullet-holding");
      const state = {
        block,
        bullet,
        ghost: null,
        startX: touch.clientX,
        startY: touch.clientY,
        x: touch.clientX,
        y: touch.clientY,
        dragging: false,
        row: null,
        scrollFrame: null,
        timer: setTimeout(() => this._beginMoveTouchDrag(), 400),
      };
      state.onMove = (e) => this._onMoveTouchMove(e);
      state.onEnd = (e) => this._onMoveTouchEnd(e);
      // Capture phase so a finished drag can swallow the touchend before
      // the bullet sees it and treats the hold as a tap (todo toggle).
      document.addEventListener("touchmove", state.onMove, {
        passive: false,
        capture: true,
      });
      document.addEventListener("touchend", state.onEnd, { capture: true });
      document.addEventListener("touchcancel", state.onEnd, {
        capture: true,
      });
      this._moveTouch = state;
    },

    _beginMoveTouchDrag() {
      const state = this._moveTouch;
      if (!state) return;
      state.dragging = true;
      state.bullet?.classList?.remove("block-bullet-holding");
      this.onMoveDragStart(state.block, {});
      navigator.vibrate?.(15);
      document.body.classList.add("block-touch-dragging");
      state.ghost = this._createMoveTouchGhost(state.block);
      this._positionMoveTouchGhost();
      this._autoScrollMoveTouch();
    },

    // A chip with the block's first line rides just above the finger,
    // since the finger itself covers the row being dragged.
    _createMoveTouchGhost(block) {
      const ghost = document.createElement("div");
      ghost.className = "block-touch-ghost";
      const firstLine = (block.content || "").split("\n")[0].trim();
      const count = this.blockDrag?.uuids?.size || 1;
      ghost.textContent =
        count > 1 ? `${count} blocks` : firstLine.slice(0, 60) || "block";
      document.body.appendChild(ghost);
      return ghost;
    },

    _positionMoveTouchGhost() {
      const state = this._moveTouch;
      if (!state?.ghost) return;
      state.ghost.style.transform = `translate(${state.x + 12}px, ${state.y - 44}px)`;
    },

    _onMoveTouchMove(event) {
      const state = this._moveTouch;
      if (!state) return;
      const touch = event.touches[0];
      state.x = touch.clientX;
      state.y = touch.clientY;
      if (!state.dragging) {
        // Moving before the hold fires means the user is scrolling.
        const moved =
          Math.abs(state.x - state.startX) > 10 ||
          Math.abs(state.y - state.startY) > 10;
        if (moved) this.cancelMoveTouch();
        return;
      }
      event.preventDefault();
      this._positionMoveTouchGhost();
      this._updateMoveTouchTarget();
    },

    _updateMoveTouchTarget() {
      const state = this._moveTouch;
      const row = document
        .elementFromPoint(state.x, state.y)
        ?.closest?.("[data-block-uuid] .block");
      const uuid = row
        ?.closest("[data-block-uuid]")
        ?.getAttribute("data-block-uuid");
      const target = uuid
        ? this.getAllBlocks().find((b) => b.uuid === uuid)
        : null;
      if (!target) {
        state.row = null;
        this.blockDropTarget = null;
        return;
      }
      state.row = { el: row, block: target };
      this.onMoveDragOver(target, this._moveTouchEvent(row, state.y));
    },

    _moveTouchEvent(row, clientY) {
      return {
        currentTarget: row,
        clientY,
        preventDefault() {},
        stopPropagation() {},
      };
    },

    async _onMoveTouchEnd(event) {
      const state = this._moveTouch;
      if (!state) return;
      const { dragging, row, y } = state;
      this.cancelMoveTouch({ keepDrag: dragging });
      if (!dragging) return;
      event.preventDefault();
      event.stopPropagation();
      if (row && this.blockDrag) {
        await this.onMoveDrop(row.block, this._moveTouchEvent(row.el, y));
      }
      this.onMoveDragEnd();
    },

    // Scroll whatever is scrolling the page while the finger sits near
    // the top or bottom edge, so a block can travel past the viewport.
    _autoScrollMoveTouch() {
      const state = this._moveTouch;
      if (!state?.dragging) return;
      const edge = 60;
      const speed =
        state.y < edge ? -12 : state.y > window.innerHeight - edge ? 12 : 0;
      if (speed) {
        const scroller = this._scrollParent(state.row?.el || this.$el);
        scroller.scrollBy(0, speed);
        this._updateMoveTouchTarget();
      }
      state.scrollFrame = requestAnimationFrame(() =>
        this._autoScrollMoveTouch()
      );
    },

    _scrollParent(el) {
      let node = el?.parentElement;
      while (node && node !== document.body) {
        const { overflowY } = getComputedStyle(node);
        if (
          (overflowY === "auto" || overflowY === "scroll") &&
          node.scrollHeight > node.clientHeight
        ) {
          return node;
        }
        node = node.parentElement;
      }
      return document.scrollingElement || document.documentElement;
    },

    cancelMoveTouch({ keepDrag = false } = {}) {
      const state = this._moveTouch;
      if (!state) return;
      clearTimeout(state.timer);
      if (state.scrollFrame) cancelAnimationFrame(state.scrollFrame);
      document.removeEventListener("touchmove", state.onMove, {
        capture: true,
      });
      document.removeEventListener("touchend", state.onEnd, {
        capture: true,
      });
      document.removeEventListener("touchcancel", state.onEnd, {
        capture: true,
      });
      document.body.classList.remove("block-touch-dragging");
      state.bullet?.classList?.remove("block-bullet-holding");
      state.ghost?.remove();
      this._moveTouch = null;
      if (state.dragging && !keepDrag) this.onMoveDragEnd();
    },

    _dropForbidden(block) {
      // A dragged block can't drop onto itself or anything inside its
      // own subtree — that would detach the subtree from the tree.
      if (!this.blockDrag) return true;
      let current = block;
      while (current) {
        if (this.blockDrag.uuids.has(current.uuid)) return true;
        current = current.parent || null;
      }
      return false;
    },

    _draggedTopBlocks() {
      // Dragged blocks whose parent isn't also dragged — the top of
      // the dragged forest, in document order. Mirrors the backend's
      // bulk-move logic; descendants ride along with their ancestor.
      const uuids = this.blockDrag?.uuids;
      if (!uuids) return [];
      return this.flattenBlockTree(this.directBlocks).filter(
        (b) => uuids.has(b.uuid) && !(b.parent && uuids.has(b.parent.uuid))
      );
    },

    onBlockContentChange(block, newContent) {
      // Just update the local content, don't save yet
      block.content = newContent;
    },

    async onBlockKeyDown(event, block) {
      // Alt+Shift+ArrowUp/Down: move block
      if (event.altKey && event.shiftKey && event.key === "ArrowUp") {
        event.preventDefault();
        const cursorPos = event.target.selectionStart;
        const wasEditing = block.isEditing;
        await this.moveBlockUp(block);
        this.restoreBlockFocus(block.uuid, wasEditing, cursorPos);
        return;
      }
      if (event.altKey && event.shiftKey && event.key === "ArrowDown") {
        event.preventDefault();
        const cursorPos = event.target.selectionStart;
        const wasEditing = block.isEditing;
        await this.moveBlockDown(block);
        this.restoreBlockFocus(block.uuid, wasEditing, cursorPos);
        return;
      }
      // Cmd/Ctrl+Shift+Backspace: delete block
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        event.key === "Backspace"
      ) {
        event.preventDefault();
        await this.deleteBlock(block);
        return;
      }
      // Cmd/Ctrl+. or Shift+F10: open context menu for this block
      if (
        ((event.metaKey || event.ctrlKey) && event.key === ".") ||
        (event.shiftKey && event.key === "F10")
      ) {
        event.preventDefault();
        document.dispatchEvent(
          new CustomEvent("openBlockContextMenu", {
            detail: { uuid: block.uuid },
          })
        );
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        await this.updateBlock(block, block.content, true);
        block.isEditing = false;
        // Return focus to the display element so tab navigation continues
        this.$nextTick(() => {
          const display = document.querySelector(
            `[data-block-uuid="${block.uuid}"] .block-content-display`
          );
          if (display) display.focus();
        });
        return;
      } else if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        // Save current block before creating new one
        await this.updateBlock(block, block.content, true);
        await this.createBlockAfter(block);
      } else if (
        event.key === "Backspace" &&
        block.content.trim() === "" &&
        event.target.selectionStart === 0
      ) {
        event.preventDefault();
        // If block has children (is a parent), delete it and go to previous block
        if (block.children && block.children.length > 0) {
          await this.deleteEmptyBlock(block);
        } else if (block.parent) {
          // If block has no children but has a parent, unindent it
          await this.outdentBlock(block);
        } else {
          // If block is at root level with no children, delete it
          await this.deleteEmptyBlock(block);
        }
      } else if (event.key === " " || event.key === "Spacebar") {
        // Handle double-space indentation for mobile users (mobile might use "Spacebar" instead of " ")
        const textarea = event.target;
        const currentContent = textarea.value;
        const cursorPos = textarea.selectionStart;

        // Check if the previous character is also a space (double-space) AND we're at the beginning of the block
        if (
          cursorPos > 0 &&
          currentContent[cursorPos - 1] === " " &&
          cursorPos <= 2
        ) {
          event.preventDefault();
          // Remove the current space that would be added and the previous space
          const newContent =
            currentContent.slice(0, cursorPos - 1) +
            currentContent.slice(cursorPos);
          block.content = newContent;

          // Update textarea value and cursor position
          textarea.value = newContent;
          textarea.setSelectionRange(cursorPos - 1, cursorPos - 1);

          // Save current content and indent the block
          await this.updateBlock(block, newContent, true);
          await this.indentBlock(block);
        }
      } else if (event.key === "Tab") {
        event.preventDefault();
        if (event.shiftKey) {
          // Outdent - move block to parent's level
          await this.outdentBlock(block);
        } else {
          // Indent - make this block a child of the previous sibling
          await this.indentBlock(block);
        }
      } else if (event.key === "ArrowDown") {
        const textarea = event.target;
        const cursorPos = textarea.selectionStart;
        const value = textarea.value;

        // For single line content, check if cursor is at end
        if (value.indexOf("\n") === -1) {
          // Single line - if cursor is at end, move to next block
          if (cursorPos === value.length) {
            event.preventDefault();
            this.focusNextBlock(block);
          }
        } else {
          // Multi-line content
          const lines = value.substr(0, cursorPos).split("\n");
          const currentLine = lines.length - 1;
          const totalLines = value.split("\n").length;

          // If cursor is on the last line, move to next block
          if (currentLine === totalLines - 1) {
            event.preventDefault();
            this.focusNextBlock(block);
          }
        }
      } else if (event.key === "ArrowUp") {
        const textarea = event.target;
        const cursorPos = textarea.selectionStart;
        const value = textarea.value;

        // For single line content, check if cursor is at beginning
        if (value.indexOf("\n") === -1) {
          // Single line - if cursor is at beginning, move to previous block
          if (cursorPos === 0) {
            event.preventDefault();
            this.focusPreviousBlock(block);
          }
        } else {
          // Multi-line content
          const lines = value.substr(0, cursorPos).split("\n");
          const currentLine = lines.length - 1;

          // If cursor is on the first line, move to previous block
          if (currentLine === 0) {
            event.preventDefault();
            this.focusPreviousBlock(block);
          }
        }
      }
    },

    addNewBlock() {
      this.createBlock("");
    },

    async indentBlock(block) {
      // Find the previous sibling block to make it the parent
      const previousSibling = this.findPreviousSibling(block);
      if (!previousSibling) return; // Can't indent if no previous sibling

      this.isIndentingOrOutdenting = true;
      try {
        // Save current content first
        await this.updateBlock(block, block.content, true);

        // Update the block's parent and order
        const newOrder = this.getNextChildOrder(previousSibling);
        const result = await window.apiService.updateBlock(block.uuid, {
          parent: previousSibling.uuid,
          order: newOrder,
        });

        if (result.success) {
          // Update local state
          this.removeBlockFromCurrentParent(block);

          // Add to new parent's children
          if (!previousSibling.children) previousSibling.children = [];
          block.parent = previousSibling;
          block.order = newOrder;
          previousSibling.children.push(block);
          previousSibling.children.sort((a, b) => a.order - b.order);

          // Re-enter editing mode (blur may have fired during DOM update) and focus
          this.$nextTick(() => {
            block.isEditing = true;
            this.$nextTick(() => {
              this.isIndentingOrOutdenting = false;
              const textarea = document.querySelector(
                `[data-block-uuid="${block.uuid}"] textarea`
              );
              if (textarea) textarea.focus();
            });
          });
        }
      } catch (error) {
        this.isIndentingOrOutdenting = false;
        console.error("Failed to indent block:", error);
      }
    },

    async outdentBlock(block) {
      if (!block.parent) return; // Already at root level

      this.isIndentingOrOutdenting = true;
      try {
        // Save current content first
        await this.updateBlock(block, block.content, true);

        // Move to parent's level, right after parent
        const grandparent = block.parent.parent;
        const newOrder = block.parent.order + 1;

        // Update orders of siblings that come after the parent
        await this.updateSiblingOrders(grandparent, newOrder);

        const result = await window.apiService.updateBlock(block.uuid, {
          parent: grandparent ? grandparent.uuid : null,
          order: newOrder,
        });

        if (result.success) {
          // Update local state
          this.removeBlockFromCurrentParent(block);

          // Add to new parent level
          block.parent = grandparent;
          block.order = newOrder;

          if (grandparent) {
            if (!grandparent.children) grandparent.children = [];
            grandparent.children.push(block);
            grandparent.children.sort((a, b) => a.order - b.order);
          } else {
            this.directBlocks.push(block);
            this.directBlocks.sort((a, b) => a.order - b.order);
          }

          // Re-enter editing mode (blur may have fired during DOM update) and focus
          this.$nextTick(() => {
            block.isEditing = true;
            this.$nextTick(() => {
              this.isIndentingOrOutdenting = false;
              const textarea = document.querySelector(
                `[data-block-uuid="${block.uuid}"] textarea`
              );
              if (textarea) textarea.focus();
            });
          });
        }
      } catch (error) {
        this.isIndentingOrOutdenting = false;
        console.error("Failed to outdent block:", error);
      }
    },

    findPreviousSibling(block) {
      const siblings = block.parent ? block.parent.children : this.directBlocks;
      const currentIndex = siblings.findIndex((b) => b.uuid === block.uuid);
      return currentIndex > 0 ? siblings[currentIndex - 1] : null;
    },

    getNextChildOrder(parentBlock) {
      if (!parentBlock.children || parentBlock.children.length === 0) return 0;
      return Math.max(...parentBlock.children.map((child) => child.order)) + 1;
    },

    removeBlockFromCurrentParent(block) {
      if (block.parent) {
        const parentChildren = block.parent.children || [];
        const index = parentChildren.findIndex(
          (child) => child.uuid === block.uuid
        );
        if (index !== -1) {
          parentChildren.splice(index, 1);
        }
      } else {
        const index = this.directBlocks.findIndex((b) => b.uuid === block.uuid);
        if (index !== -1) {
          this.directBlocks.splice(index, 1);
        }
      }
    },

    async updateSiblingOrders(parent, fromOrder) {
      const siblings = parent ? parent.children : this.directBlocks;
      const reorderPayload = [];

      for (const sibling of siblings) {
        if (sibling.order >= fromOrder) {
          sibling.order += 1;
          reorderPayload.push({ uuid: sibling.uuid, order: sibling.order });
        }
      }

      if (reorderPayload.length === 0) return;

      const result = await window.apiService.reorderBlocks(reorderPayload);
      if (!result.success) throw new Error("failed to reorder siblings");
    },

    formatContentWithTags(content, blockType = null, properties = null) {
      if (!content) return "";

      // Touch the key so Vue tracks it as a dependency of this render —
      // see brainspreadEmojiRenderMixin.
      void this.emojiRenderKey;

      const escapeHtml = (s) =>
        s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

      // Render a fenced code block. Recognized languages (mermaid, csv,
      // tsv) get specialized rendering; everything else falls through to
      // <pre><code> tagged for Prism syntax highlighting. `forceRaw`
      // suppresses the specialized renderers so the toggle in the block
      // menu can fall back to the plain code view. `resizable` adds a
      // corner drag-handle on the mermaid wrapper — only meaningful for
      // code-typed blocks where the block-level properties.size has
      // somewhere to land.
      const renderCodeBlock = (
        source,
        lang,
        forceRaw = false,
        resizable = false
      ) => {
        const langLower = lang ? lang.toLowerCase() : "";
        const langBadge = lang
          ? `<span class="block-code-lang">${escapeHtml(lang)}</span>`
          : "";
        if (!forceRaw && langLower === "mermaid") {
          const attrEscaped = escapeHtml(source).replace(/"/g, "&quot;");
          const wrapperClass = resizable
            ? "block-mermaid-wrapper block-resizable"
            : "block-mermaid-wrapper";
          const handle = resizable
            ? '<div class="block-resize-handle" aria-hidden="true"></div>'
            : "";
          const openBtn =
            '<button type="button" class="block-mermaid-open" title="Open diagram in new tab" aria-label="Open diagram in new tab">↗</button>';
          return `<div class="${wrapperClass}">${langBadge}<div class="block-mermaid" data-mermaid-source="${attrEscaped}"></div>${openBtn}${handle}</div>`;
        }
        if (
          !forceRaw &&
          (langLower === "csv" || langLower === "tsv") &&
          window.brainspreadCsv
        ) {
          const tableHtml = window.brainspreadCsv.renderCsvTable(
            source,
            langLower === "tsv" ? "\t" : ","
          );
          if (tableHtml) {
            return `<div class="block-csv-wrapper">${langBadge}${tableHtml}</div>`;
          }
          // Empty/invalid CSV — fall through to the plain code rendering
          // below so the user still sees their source.
        }
        const escaped = escapeHtml(source);
        // Tag <code> with a Prism language class so the autoloader can
        // pick up the right grammar after mount. The autoloader fetches
        // each language file lazily on first use, so unused languages
        // cost nothing at app boot.
        const safeLang = langLower.replace(/[^\w-]/g, "");
        const langClass = safeLang ? ` class="language-${safeLang}"` : "";
        return `<div class="block-code-wrapper">${langBadge}<pre class="block-code"><code${langClass}>${escaped}</code></pre></div>`;
      };

      // Code-typed blocks render their entire content as a single fenced
      // block with no other markdown formatting applied. The wrapper is
      // resizable (mermaid only) since the block-level properties.size
      // has somewhere to land.
      if (blockType === "code") {
        const lang = properties?.language || "";
        const forceRaw = properties?.render === "raw";
        return renderCodeBlock(content, lang, forceRaw, true);
      }

      let formatted = content;

      // Strip todo-state prefix from display since the checkbox already shows state
      if (
        blockType &&
        ["todo", "doing", "done", "later", "wontdo"].includes(blockType)
      ) {
        formatted = formatted.replace(
          /^(WONTDO|LATER|DOING|DONE|TODO)\s*:?\s*/i,
          ""
        );
      }

      // Extract triple-backtick fenced code blocks BEFORE the single-
      // backtick span regex below; otherwise the leading ``` gets eaten as
      // an inline code span and the remaining backticks render as stray
      // text. The placeholder survives the rest of the markdown
      // transforms and is restored at the end.
      const fenceSegments = [];
      formatted = formatted.replace(
        /```([^\n`]*)\n([\s\S]*?)```/g,
        (_match, lang, code) => {
          const idx = fenceSegments.length;
          // Drop the trailing newline before the closing fence so the
          // rendered <pre> doesn't carry an extra blank line.
          const trimmedCode = code.replace(/\n$/, "");
          fenceSegments.push({ lang: lang.trim(), code: trimmedCode });
          return `\x00FENCE${idx}\x00`;
        }
      );

      // Extract backtick code spans first to protect them from other formatting
      const codeSegments = [];
      formatted = formatted.replace(/`([^`]+)`/g, (_match, code) => {
        const idx = codeSegments.length;
        codeSegments.push(code);
        return `\x00CODE${idx}\x00`;
      });

      // Substitute :shortcode: emoji. Runs after the code/fence
      // extraction above so `:joy:` inside a code span stays literal,
      // and before the emphasis transforms since the emoji it emits
      // contain no markdown punctuation. No-op when the user has emoji
      // rendering turned off — the block content itself always keeps
      // the shortcode text.
      if (window.brainspreadEmoji) {
        formatted = window.brainspreadEmoji.render(formatted);
      }

      // Extract backslash-escaped characters to protect them from formatting
      const escapedChars = [];
      formatted = formatted.replace(/\\([*_~`\\#>])/g, (_match, char) => {
        const idx = escapedChars.length;
        escapedChars.push(char);
        return `\x00ESC${idx}\x00`;
      });

      // Extract markdown links [text](url) before other transforms can munge
      // the brackets. Stored as placeholders and restored as <a> tags at the
      // end so emphasis/etc inside the link text still gets formatted.
      const linkSegments = [];
      formatted = formatted.replace(
        /\[([^\]]+)\]\(([^)]+)\)/g,
        (_match, text, url) => {
          const idx = linkSegments.length;
          linkSegments.push({ text, url });
          return `\x00LINK${idx}\x00`;
        }
      );

      // Extract key::value properties as placeholders so later markdown
      // transforms (emphasis, URL linkification) don't touch the chip
      // text — a value like *foo* would otherwise pick up italics, and
      // a lone cron `*` sitting next to another one (e.g. `trigger::
      // schedule cron 0 6 1 * *`) would otherwise get swallowed as
      // empty emphasis (`* *` reads as an opening and closing marker
      // around a single space).
      //
      // Mirrors extract_properties_from_content's two passes: a
      // property at the start of a line may carry a multi-word value,
      // consumed up to the next `word::` token so a second inline
      // property on the same line still gets split out; a property
      // appearing elsewhere on the line is single-token. `sep` is
      // whatever whitespace (none or one-or-more spaces) followed the
      // `::` as typed — the chip echoes it verbatim so `key::value` and
      // `key:: value` each render the way they were written, while the
      // key/value used for the href and data attributes stay trimmed.
      const propertySegments = [];
      formatted = formatted.replace(
        /^(\s*)([a-zA-Z0-9_-]+)::(\s*)(.+)$/gm,
        (match, leading, key, sep, rest) => {
          const words = rest.split(/\s+/);
          let stop = words.length;
          for (let i = 0; i < words.length; i++) {
            if (/^[a-zA-Z0-9_-]+::/.test(words[i])) {
              stop = i;
              break;
            }
          }
          if (stop === 0) return match;
          const value = words.slice(0, stop).join(" ");
          const remainder = words.slice(stop).join(" ");
          const idx = propertySegments.length;
          propertySegments.push({ key, value, sep });
          return remainder
            ? `${leading}\x00PROP${idx}\x00 ${remainder}`
            : `${leading}\x00PROP${idx}\x00`;
        }
      );
      formatted = formatted.replace(
        /\b([a-zA-Z0-9_-]+)::(\s*)([^\s]+)/g,
        (_match, key, sep, value) => {
          const idx = propertySegments.length;
          propertySegments.push({ key, value, sep });
          return `\x00PROP${idx}\x00`;
        }
      );

      // Format lines starting with > as blockquotes
      formatted = formatted.replace(
        /^>\s?(.+)/gm,
        '<span class="markdown-quote">$1</span>'
      );

      // Replace all bold and italic markdown ***text*** with styled spans (must be first)
      formatted = formatted.replace(
        /\*\*\*(.+?)\*\*\*/g,
        '<span class="markdown-bold-italic">$1</span>'
      );

      // Replace bold markdown **text** with styled spans
      formatted = formatted.replace(
        /\*\*(.+?)\*\*/g,
        '<span class="markdown-bold">$1</span>'
      );

      // Replace bold markdown __text__ with styled spans
      formatted = formatted.replace(
        /__(.+?)__/g,
        '<span class="markdown-bold">$1</span>'
      );

      // Replace italic markdown *text* with styled spans (single asterisks)
      formatted = formatted.replace(
        /\*([^*]+?)\*/g,
        '<span class="markdown-italic">$1</span>'
      );

      // Replace italic markdown _text_ with styled spans (single
      // underscores). Word-boundary guarded, per CommonMark: intra-word
      // underscores are literal, so snake_case tokens like move_to_daily
      // don't sprout italics mid-word.
      formatted = formatted.replace(
        /(^|[^\w])_([^_\s][^_]*?)_(?!\w)/g,
        '$1<span class="markdown-italic">$2</span>'
      );

      // Replace strikethrough markdown ~~text~~ with styled spans
      formatted = formatted.replace(
        /~~(.+?)~~/g,
        '<span class="markdown-strikethrough">$1</span>'
      );

      // Replace highlight markdown ==text== with styled spans
      formatted = formatted.replace(
        /==(.+?)==/g,
        '<span class="markdown-highlight">$1</span>'
      );

      // Linkify bare URLs (https://, http://, www.) that aren't already
      // wrapped in a markdown link placeholder.
      formatted = formatted.replace(
        /(^|[\s(])((?:https?:\/\/|www\.)[^\s<>"]+[^\s<>".,;:!?)])/g,
        (_match, lead, url) => {
          const safe = this.safeUrl(url);
          if (!safe) return _match;
          return `${lead}<a class="markdown-link" href="${this.escapeAttr(safe)}" target="_blank" rel="noopener noreferrer">${this.escapeHtml(url)}</a>`;
        }
      );

      // Restore markdown link placeholders as <a> tags. URL is escaped into
      // the href attribute; unsafe schemes fall back to plain text.
      linkSegments.forEach(({ text, url }, idx) => {
        const safe = this.safeUrl(url);
        const replacement = safe
          ? `<a class="markdown-link" href="${this.escapeAttr(safe)}" target="_blank" rel="noopener noreferrer">${text}</a>`
          : `[${text}](${this.escapeHtml(url)})`;
        formatted = formatted.split(`\x00LINK${idx}\x00`).join(replacement);
      });

      // Replace hashtags with clickable anchor elements so browsers support
      // cmd+click, middle-click, right-click → open in new tab. Code spans
      // and fenced blocks are still placeholders here, so `#foo` inside
      // `` `code` `` or ```` ```...``` ```` is intentionally not matched.
      //
      // Highlighting (the pill styling) is a per-user display setting
      // (content-highlighting.js) — off just drops `.inline-tag`, so the
      // link is unstyled text rather than a chip, but `.inline-tag-plain`
      // keeps it clickable with a hover underline like a normal link.
      const hashtagsHighlighted =
        window.brainspreadContentHighlighting?.hashtagsEnabled() !== false;
      const hashtagClass = hashtagsHighlighted
        ? "inline-tag clickable-tag"
        : "inline-tag-plain";
      formatted = formatted.replace(
        /#([a-zA-Z0-9_-]+)/g,
        `<a class="${hashtagClass}" href="/knowledge/page/$1/" data-tag="$1">#$1</a>`
      );

      // Restore key::value property placeholders as chips, and route to
      // the saved-views page with prefill params so the user lands on a
      // property_eq query they can run or save. The key and value each
      // get their own per-user highlighting setting: the key keeps the
      // hashtag's pill look (.inline-tag), but the value — which can
      // run to a full cron expression or query string, unlike a short
      // hashtag — gets a softer, lower-contrast highlight
      // (.inline-property-value) so a long value doesn't read as one
      // solid block of color. Either half falls back to
      // .inline-tag-plain (plain text, still part of the link) when
      // its setting is off.
      const propertyKeysHighlighted =
        window.brainspreadContentHighlighting?.propertyKeysEnabled() !== false;
      const propertyValuesHighlighted =
        window.brainspreadContentHighlighting?.propertyValuesEnabled() !==
        false;
      const propertyKeyClass = propertyKeysHighlighted
        ? "inline-tag"
        : "inline-tag-plain";
      const propertyValueClass = propertyValuesHighlighted
        ? "inline-property-value"
        : "inline-tag-plain";
      // Both halves are padded chips when highlighted, and that padding
      // already reads as the gap, so the typed space after `::` only
      // renders when a half falls back to plain text.
      const renderSeparator = !(
        propertyKeysHighlighted && propertyValuesHighlighted
      );
      propertySegments.forEach(({ key, value, sep }, idx) => {
        const safeKey = this.escapeHtml(key);
        const safeValue = this.escapeHtml(value);
        const safeSep = renderSeparator ? sep || "" : "";
        const href =
          `/knowledge/views/?property_key=${encodeURIComponent(key)}` +
          `&property_value=${encodeURIComponent(value)}`;
        const replacement =
          `<a class="inline-property clickable-tag" ` +
          `href="${href}" ` +
          `data-property-key="${this.escapeAttr(key)}" ` +
          `data-property-value="${this.escapeAttr(value)}">` +
          `<span class="${propertyKeyClass}">${safeKey}::</span>` +
          `<span class="${propertyValueClass}">${safeSep}${safeValue}</span>` +
          `</a>`;
        formatted = formatted.split(`\x00PROP${idx}\x00`).join(replacement);
      });

      // Restore inline code spans now that hashtag replacement is done.
      codeSegments.forEach((code, idx) => {
        const safeCode = code
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
        formatted = formatted
          .split(`\x00CODE${idx}\x00`)
          .join(`<code class="markdown-code">${safeCode}</code>`);
      });

      // Restore escaped characters as literal text (done last so escaped `#`
      // doesn't get re-matched by the hashtag regex).
      escapedChars.forEach((char, idx) => {
        formatted = formatted.split(`\x00ESC${idx}\x00`).join(char);
      });

      // Restore fenced code blocks last so their inner content was never
      // run through any of the markdown transforms above. The block's
      // properties.render flag forces every inline fence in the block to
      // its raw view together — that's the granularity the context-menu
      // toggle operates at, since one block can hold several fences and
      // toggling them individually would need per-fence UI. Same story
      // for resize: every inline mermaid fence in the block shares the
      // block-level properties.size.
      const inlineForceRaw = properties?.render === "raw";
      fenceSegments.forEach((seg, idx) => {
        formatted = formatted
          .split(`\x00FENCE${idx}\x00`)
          .join(renderCodeBlock(seg.code, seg.lang, inlineForceRaw, true));
      });

      return formatted;
    },

    safeUrl(rawUrl) {
      if (!rawUrl) return null;
      const trimmed = String(rawUrl).trim();
      if (!trimmed) return null;
      // Block dangerous schemes outright.
      if (/^(javascript|data|vbscript|file):/i.test(trimmed)) return null;
      // Bare www. → assume https.
      if (/^www\./i.test(trimmed)) return "https://" + trimmed;
      // Trusted schemes pass through.
      if (/^(https?:|mailto:|tel:|\/|#)/i.test(trimmed)) return trimmed;
      // Anything else (e.g. some.com without scheme) → treat as https.
      if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(trimmed)) return "https://" + trimmed;
      return null;
    },

    escapeAttr(value) {
      return String(value)
        .replace(/&/g, "&amp;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    },

    escapeHtml(value) {
      return String(value)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
    },

    handleWindowBlur() {
      this.windowWasBlurred = true;
    },

    handleWindowFocus() {
      // Only restore editing after a real window blur. iOS Safari
      // fires "focus" on the window when the soft keyboard dismisses
      // (e.g. tap on a bullet outside the active textarea); restoring
      // editing in that case yanks the page back to the block we were
      // just on, jittering away from the one the user actually
      // toggled.
      if (!this.windowWasBlurred) return;
      this.windowWasBlurred = false;
      // Only restore the last block when focus has truly been lost
      // (body). If the user is interacting with the chat panel, a modal
      // input, the sidebar, etc, leave that focus alone — the page
      // shouldn't yank the cursor back.
      const active = document.activeElement;
      if (active && active !== document.body) {
        return;
      }
      if (this.lastEditingBlockUuid) {
        const block = this.getAllBlocks().find(
          (b) => b.uuid === this.lastEditingBlockUuid
        );
        if (block) {
          this.startEditing(block);
        }
      }
    },

    // A refresh throws away which block was being edited. Stash it per
    // tab (sessionStorage) on the way out and pick it back up once the
    // page has loaded, so a reload drops you back where you were typing.
    editingReloadKey() {
      return `brainspread:editing:${this.currentDate || this.pageSlug}`;
    },

    // Only ever writes: by pagehide the textarea may already have lost
    // focus, and that must not wipe what beforeunload just saved. The
    // entry is one-shot, consumed by the next load.
    rememberEditingForReload() {
      const snapshot = window.blockFocus?.capture();
      if (!snapshot) return;
      try {
        sessionStorage.setItem(
          this.editingReloadKey(),
          JSON.stringify(snapshot)
        );
      } catch (e) {
        // Storage can be unavailable (private mode); skip silently.
      }
    },

    restoreEditingAfterReload() {
      let snapshot = null;
      try {
        const key = this.editingReloadKey();
        snapshot = JSON.parse(sessionStorage.getItem(key) || "null");
        sessionStorage.removeItem(key);
      } catch (e) {
        return;
      }
      if (!snapshot || this.monitorMode) return;
      // A deep link to a block wins over where you happened to be typing.
      if (/^#block-/.test(window.location.hash || "")) return;
      const active = document.activeElement;
      if (active && active !== document.body) return;
      this.$nextTick(() => window.blockFocus?.resume(snapshot));
    },

    handleResumeBlockEditing(event) {
      const uuid = event?.detail?.uuid;
      if (!uuid) return;
      const block = this.getAllBlocks().find((b) => b.uuid === uuid);
      if (!block) return;
      this.startEditing(block);
      const { selectionStart, selectionEnd } = event.detail;
      if (typeof selectionStart !== "number") return;
      this.$nextTick(() => {
        const textarea = document.querySelector(
          `[data-block-uuid="${uuid}"] textarea`
        );
        if (textarea) {
          textarea.setSelectionRange(
            selectionStart,
            typeof selectionEnd === "number" ? selectionEnd : selectionStart
          );
        }
      });
    },

    // A block-scoped popover or modal (schedule, AI chat, info, history)
    // takes focus from the textarea the user was typing in. Snapshot it
    // on open and hand it back on close so they can keep typing. Opened
    // from the context menu or a button there's no textarea to snapshot,
    // so fall back to the block itself: closing still lands you in it
    // instead of leaving nothing selected.
    captureSurfaceFocus(block) {
      const snapshot = window.blockFocus?.capture() || null;
      if (block?.uuid && snapshot?.uuid !== block.uuid) {
        this._surfaceFocus = { uuid: block.uuid };
        return;
      }
      this._surfaceFocus = snapshot;
    },

    resumeSurfaceFocus() {
      const snapshot = this._surfaceFocus;
      this._surfaceFocus = null;
      window.blockFocus?.resume(snapshot);
    },

    startEditing(block) {
      if (this.monitorMode) return;
      this.lastEditingBlockUuid = block.uuid;
      // Clear any block selection when entering edit mode
      if (this.selectionAnchorUuid) {
        this.clearBlockSelection();
      }
      // Stop editing all other blocks first (save them)
      const allBlocks = this.getAllBlocks();
      allBlocks.forEach((b) => {
        if (b.uuid !== block.uuid && b.isEditing) {
          this.updateBlock(b, b.content, true); // Save without reload
          b.isEditing = false;
        }
      });

      block.isEditing = true;
      this.$nextTick(() => {
        // Focus the specific textarea for this block
        const blockElement = document.querySelector(
          `[data-block-uuid="${block.uuid}"] textarea`
        );
        if (blockElement) {
          blockElement.focus();
        }
      });
    },

    async stopEditing(block) {
      // Don't stop editing if we're navigating between blocks
      if (this.isNavigating) {
        this.isNavigating = false;
        return;
      }

      // Don't stop editing during indent/outdent; content is already saved there
      if (this.isIndentingOrOutdenting) {
        return;
      }

      // Don't try to save blocks that are being deleted
      if (this.deletingBlocks.has(block.uuid)) {
        block.isEditing = false;
        return;
      }

      // Close the editor immediately on blur. If startEditing runs during
      // the save await (e.g. restoreBlockFocus after a move), it will set
      // isEditing=true again, which we leave alone.
      block.isEditing = false;
      await this.updateBlock(block, block.content, true);
    },

    getAllBlocks() {
      // Get all blocks in document order (flattened tree)
      const result = [];
      const addBlocks = (blocks) => {
        for (const block of blocks) {
          result.push(block);
          if (block.children && block.children.length) {
            addBlocks(block.children);
          }
        }
      };
      addBlocks(this.directBlocks);
      return result;
    },

    restoreBlockFocus(uuid, wasEditing, cursorPos) {
      this.$nextTick(() => {
        this.$nextTick(() => {
          const newBlock = this.getAllBlocks().find((b) => b.uuid === uuid);
          if (!newBlock) return;
          if (wasEditing) {
            this.startEditing(newBlock);
            if (typeof cursorPos === "number") {
              this.$nextTick(() => {
                const textarea = document.querySelector(
                  `[data-block-uuid="${uuid}"] textarea`
                );
                if (textarea) {
                  textarea.setSelectionRange(cursorPos, cursorPos);
                }
              });
            }
          } else {
            const display = document.querySelector(
              `[data-block-uuid="${uuid}"] .block-content-display`
            );
            if (display) display.focus();
          }
        });
      });
    },

    focusNextBlock(currentBlock) {
      const allBlocks = this.getAllBlocks();
      const currentIndex = allBlocks.findIndex(
        (b) => b.uuid === currentBlock.uuid
      );

      if (currentIndex >= 0 && currentIndex < allBlocks.length - 1) {
        const nextBlock = allBlocks[currentIndex + 1];
        this.isNavigating = true;
        this.startEditing(nextBlock);
      }
    },

    focusPreviousBlock(currentBlock) {
      const allBlocks = this.getAllBlocks();
      const currentIndex = allBlocks.findIndex(
        (b) => b.uuid === currentBlock.uuid
      );

      if (currentIndex > 0) {
        const previousBlock = allBlocks[currentIndex - 1];
        this.isNavigating = true;
        this.startEditing(previousBlock);
      }
    },

    // Page management methods
    togglePageMenu() {
      this.showPageMenu = !this.showPageMenu;
      if (this.showPageMenu) {
        this.$nextTick(() => {
          const firstItem = this.$el?.querySelector(
            ".context-menu-container .context-menu .context-menu-item"
          );
          if (firstItem) firstItem.focus();
        });
      }
    },

    closePageMenu() {
      this.showPageMenu = false;
    },

    closePageMenuAndRestoreFocus() {
      this.closePageMenu();
      this.$nextTick(() => {
        const menuBtn = this.$el?.querySelector(".context-menu-btn");
        if (menuBtn) menuBtn.focus();
      });
    },

    handlePageMenuKeydown(event) {
      const items = Array.from(
        this.$el?.querySelectorAll(
          ".context-menu-container .context-menu .context-menu-item"
        ) || []
      );
      if (!items.length) return;
      const currentIndex = items.indexOf(document.activeElement);

      switch (event.key) {
        case "ArrowDown":
          event.preventDefault();
          items[Math.min(currentIndex + 1, items.length - 1)].focus();
          break;
        case "ArrowUp":
          event.preventDefault();
          items[Math.max(currentIndex - 1, 0)].focus();
          break;
        case "Escape":
        case "Tab":
          event.preventDefault();
          event.stopPropagation();
          this.closePageMenuAndRestoreFocus();
          break;
        case "Home":
          event.preventDefault();
          items[0].focus();
          break;
        case "End":
          event.preventDefault();
          items[items.length - 1].focus();
          break;
      }
    },

    togglePageSortMenu() {
      this.showPageSortMenu = !this.showPageSortMenu;
      if (this.showPageSortMenu) {
        this.showPageMenu = false;
        this.$nextTick(() => {
          const firstItem = this.$el?.querySelector(
            ".page-sort-container .context-menu .context-menu-item"
          );
          if (firstItem) firstItem.focus();
        });
      }
    },

    closePageSortMenu() {
      this.showPageSortMenu = false;
    },

    closePageSortMenuAndRestoreFocus() {
      this.closePageSortMenu();
      this.$nextTick(() => {
        const btn = this.$el?.querySelector(
          ".page-sort-container .page-sort-btn"
        );
        if (btn) btn.focus();
      });
    },

    handlePageSortMenuKeydown(event) {
      const items = Array.from(
        this.$el?.querySelectorAll(
          ".page-sort-container .context-menu .context-menu-item"
        ) || []
      );
      if (!items.length) return;
      const currentIndex = items.indexOf(document.activeElement);
      switch (event.key) {
        case "ArrowDown":
          event.preventDefault();
          items[Math.min(currentIndex + 1, items.length - 1)].focus();
          break;
        case "ArrowUp":
          event.preventDefault();
          items[Math.max(currentIndex - 1, 0)].focus();
          break;
        case "Escape":
        case "Tab":
          event.preventDefault();
          event.stopPropagation();
          this.closePageSortMenuAndRestoreFocus();
          break;
        case "Home":
          event.preventDefault();
          items[0].focus();
          break;
        case "End":
          event.preventDefault();
          items[items.length - 1].focus();
          break;
      }
    },

    setSortMode(mode) {
      if (!PAGE_SORT_MODES.has(mode)) return;
      this.sortMode = mode;
      this.persistSortMode();
      this.closePageSortMenuAndRestoreFocus();
    },

    sortStorageKey() {
      return this.page?.uuid
        ? `${PAGE_SORT_STORAGE_PREFIX}${this.page.uuid}`
        : null;
    },

    persistSortMode() {
      const key = this.sortStorageKey();
      if (!key) return;
      try {
        if (this.sortMode === "manual") {
          localStorage.removeItem(key);
        } else {
          localStorage.setItem(key, this.sortMode);
        }
      } catch (e) {
        // Safari private mode / storage quota — silently degrade.
      }
    },

    hydrateSortMode() {
      const key = this.sortStorageKey();
      if (!key) {
        this.sortMode = "manual";
        return;
      }
      try {
        const saved = localStorage.getItem(key);
        this.sortMode = saved && PAGE_SORT_MODES.has(saved) ? saved : "manual";
      } catch (e) {
        this.sortMode = "manual";
      }
    },

    handlePageGlobalKeydown(event) {
      if (event.key === "Escape") {
        // app.js's document handler runs first and marks the event
        // handled when it closes a sidebar; one Escape, one layer.
        if (event.defaultPrevented) return;
        if (this.showPageSortMenu) {
          this.closePageSortMenuAndRestoreFocus();
        } else if (this.showPageMenu) {
          this.closePageMenuAndRestoreFocus();
        } else if (this.selectionMode) {
          this.exitSelectionMode();
        } else if (this.selectionAnchorUuid) {
          this.clearBlockSelection();
        }
        return;
      }
      // Cmd/Ctrl+Shift+S opens the schedule popover for the currently
      // focused block. (S for "schedule"; Chrome doesn't claim it. Note:
      // Firefox has a built-in screenshot tool on this combo, so on
      // Firefox the browser may still intercept first.) Falls back to
      // the last-edited block if focus has already left the textarea.
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        (event.key === "s" || event.key === "S")
      ) {
        const block = this.findFocusedOrLastEditingBlock();
        if (!block) return;
        event.preventDefault();
        this.scheduleBlock(block);
      }
      // Cmd/Ctrl+Shift+; opens the AI chat popover scoped to the focused
      // block. Picked semicolon because it's unclaimed across Chrome /
      // password managers / macOS system shortcuts; Cmd+Shift+L collides
      // with 1Password's global lock. Fires only when a block is in
      // scope so it's a no-op on empty pages.
      if (
        (event.metaKey || event.ctrlKey) &&
        event.shiftKey &&
        event.key === ";"
      ) {
        const block = this.findFocusedOrLastEditingBlock();
        if (!block) return;
        event.preventDefault();
        this.openBlockChatPopover(block);
      }
      // Cmd/Ctrl+D duplicates the focused block as a new sibling directly
      // below it. This overrides Chrome's "bookmark this page" shortcut,
      // which is far less useful inside the block editor.
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        event.key.toLowerCase() === "d"
      ) {
        const block = this.findFocusedOrLastEditingBlock();
        if (!block) return;
        event.preventDefault();
        this.duplicateBlock(block);
      }
      this.resumeBlockNavigationFromArrow(event);
    },

    // Plain up/down with nothing focused (e.g. after a modal closed or a
    // click on empty space) picks block navigation back up: the block you
    // were last in, else the first block going down or the last going up.
    // Focus parked on a block's non-text bits (the ⋮ button, the display
    // element) enters that block instead.
    resumeBlockNavigationFromArrow(event) {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      if (event.defaultPrevented) return;
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
        return;
      }
      if (this.monitorMode || this.selectionAnchorUuid) return;
      if (document.querySelector('[role="dialog"]')) return;
      const active = document.activeElement;
      let focusedUuid = null;
      if (active && active !== document.body) {
        const tag = active.tagName;
        if (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          active.isContentEditable
        ) {
          return;
        }
        focusedUuid = active
          .closest?.("[data-block-uuid]")
          ?.getAttribute("data-block-uuid");
        if (!focusedUuid) return;
      }
      const blocks = this.getAllBlocks();
      if (!blocks.length) return;
      const target =
        (focusedUuid && blocks.find((b) => b.uuid === focusedUuid)) ||
        blocks.find((b) => b.uuid === this.lastEditingBlockUuid) ||
        (event.key === "ArrowDown" ? blocks[0] : blocks[blocks.length - 1]);
      event.preventDefault();
      this.startEditing(target);
    },

    findFocusedOrLastEditingBlock() {
      // Prefer the block whose textarea / display element actually has focus.
      const active = document.activeElement;
      const wrapper = active?.closest?.("[data-block-uuid]");
      const focusedUuid = wrapper?.getAttribute("data-block-uuid");
      const uuid = focusedUuid || this.lastEditingBlockUuid;
      if (!uuid) return null;
      return this.getAllBlocks().find((b) => b.uuid === uuid) || null;
    },

    handleSpotlightNewBlock() {
      this.addNewBlock();
    },

    handleDocumentClick(event) {
      const contextMenuContainer = event.target.closest(
        ".context-menu-container"
      );
      const inSortContainer = event.target.closest(".page-sort-container");
      // Both menus share `.context-menu-container`, so when one is open
      // and the other's button is clicked, the closest() check would
      // keep both open. Discriminate by the more-specific
      // `.page-sort-container` to close the non-active sibling.
      if (!contextMenuContainer && this.showPageMenu) {
        this.closePageMenu();
      }
      if (!contextMenuContainer && this.showPageSortMenu) {
        this.closePageSortMenu();
      }
      if (contextMenuContainer && !inSortContainer && this.showPageSortMenu) {
        this.closePageSortMenu();
      }
      if (inSortContainer && this.showPageMenu) {
        this.closePageMenu();
      }
      // Clear block selection when clicking outside any block
      if (this.selectionAnchorUuid) {
        const clickedBlock = event.target.closest("[data-block-uuid]");
        if (!clickedBlock) {
          this.clearBlockSelection();
        }
      }
    },

    openShareModal() {
      this.shareModalOpen = true;
      this.shareLinkCopied = false;
      this.closePageMenu();
    },

    escapeCaptureFlag() {
      return "shareModalOpen";
    },

    // Called for every keydown while the share modal is open, bound
    // directly on `document` in the capture phase (see
    // brainspreadEscapeCaptureMixin in services/escape-capture.js)
    // rather than a template @keydown on the modal's own root — that
    // only fires while a descendant of the bound element is focused,
    // which breaks the moment the user clicks the modal background.
    onEscapeCapture(event) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      this.closeShareModal();
    },

    async duplicatePage() {
      // Issue #106 — clone the current page (and its block tree) into
      // a new page. Same flow whether we land on a regular page or a
      // template; the backend command picks a sensible default
      // page_type when one isn't specified.
      if (!this.page) return;
      this.closePageMenu();
      try {
        const result = await window.apiService.duplicatePage(this.page.uuid);
        if (result.success && result.data?.slug) {
          this.$parent?.addToast?.("page duplicated", "success");
          window.location.href = `/knowledge/page/${result.data.slug}/`;
        } else {
          this.$parent?.addToast?.(
            "failed to duplicate page: " +
              (result.errors?.non_field_errors?.[0] || "unknown error"),
            "error"
          );
        }
      } catch (error) {
        console.error("failed to duplicate page:", error);
        this.$parent?.addToast?.("failed to duplicate page", "error");
      }
    },

    async useThisTemplate() {
      // Issue #106: when the user is sitting on a template page, this
      // is the one-click "instantiate me" affordance — analogous to
      // clicking the template's "+" in the LeftNav, but reachable
      // straight from the page menu so they don't have to navigate
      // back out.
      if (!this.page) return;
      const title = await window.appModals.prompt({
        title: `new page from "${this.page.title}"`,
        message: "enter a title for the new page:",
        placeholder: "title",
        defaultValue: this.page.title,
        confirmLabel: "create",
      });
      this.closePageMenu();
      if (title == null) return;
      const trimmed = title.trim();
      if (!trimmed) return;

      try {
        const result = await window.apiService.duplicatePage(this.page.uuid, {
          newTitle: trimmed,
          newPageType: "page",
        });
        if (result.success && result.data?.slug) {
          window.location.href = `/knowledge/page/${result.data.slug}/`;
        } else {
          this.$parent?.addToast?.(
            "failed to create page: " +
              (result.errors?.non_field_errors?.[0] || "unknown error"),
            "error"
          );
        }
      } catch (error) {
        console.error("failed to use template:", error);
        this.$parent?.addToast?.(
          "failed to create page from template",
          "error"
        );
      }
    },

    async saveAsTemplate() {
      // Issue #106 — clone the page as page_type='template'. We leave
      // the user on the original page and surface the new template via
      // a toast + the LeftNav refresh event.
      if (!this.page) return;
      const defaultName = `${this.page.title} template`;
      const name = await window.appModals.prompt({
        title: "save as template",
        message: "name your template:",
        placeholder: "template name",
        defaultValue: defaultName,
        confirmLabel: "save",
      });
      this.closePageMenu();
      if (name == null) return;
      const trimmed = name.trim();
      if (!trimmed) return;

      try {
        const result = await window.apiService.duplicatePage(this.page.uuid, {
          newTitle: trimmed,
          newPageType: "template",
        });
        if (result.success) {
          this.$parent?.addToast?.(
            `saved "${trimmed}" as a template`,
            "success"
          );
          document.dispatchEvent(new CustomEvent("templates:changed"));
        } else {
          this.$parent?.addToast?.(
            "failed to save template: " +
              (result.errors?.non_field_errors?.[0] || "unknown error"),
            "error"
          );
        }
      } catch (error) {
        console.error("failed to save as template:", error);
        this.$parent?.addToast?.("failed to save template", "error");
      }
    },

    async addFromTemplate() {
      // Append a template's block tree onto this page. Picker is
      // filtered to page_type=template so the user only sees template
      // candidates. Cloned blocks are independent — editing them here
      // doesn't dirty the template, and re-running the action adds
      // another fresh copy at the bottom.
      if (!this.page) return;
      this.closePageMenu();
      if (!window.appModals?.pickPage) {
        console.error("appModals.pickPage is not available");
        return;
      }
      const template = await window.appModals.pickPage({
        title: "add from template",
        placeholder: "search templates…",
        confirmLabel: "add",
        pageType: "template",
      });
      if (!template) return;

      try {
        let result = await window.apiService.addTemplateBlocksToPage(
          template.uuid,
          this.page.uuid
        );
        if (!result.success) {
          throw new Error(result.errors?.non_field_errors?.[0] || "add failed");
        }
        // Interactive template: the backend reported {{input:<label>}}
        // tokens it needs values for. Prompt per label, then re-submit
        // with the answers (issue #140).
        if (result.data?.needs_input?.length) {
          const inputs = await this.promptForTemplateInputs(
            result.data.needs_input
          );
          if (inputs === null) return; // user cancelled
          result = await window.apiService.addTemplateBlocksToPage(
            template.uuid,
            this.page.uuid,
            inputs
          );
          if (!result.success) {
            throw new Error(
              result.errors?.non_field_errors?.[0] || "add failed"
            );
          }
        }
        const added = result.data?.added ?? 0;
        this.$parent?.addToast?.(
          `added ${added} block${added === 1 ? "" : "s"} from "${template.title}"`,
          "success"
        );
        await this.loadPage({ silent: true });
      } catch (error) {
        console.error("failed to add from template:", error);
        this.$parent?.addToast?.(
          `failed to add from template: ${error.message || error}`,
          "error"
        );
      }
    },

    async promptForTemplateInputs(labels) {
      // Minimal apply-time prompt flow for {{input:<label>}} tokens:
      // one prompt dialog per label, in template order. Returns a
      // label→value object, or null if the user cancels any prompt.
      const inputs = {};
      for (const label of labels) {
        const value = await window.appModals.prompt({
          title: "template input",
          message: label,
          placeholder: label,
        });
        if (value === null) return null;
        inputs[label] = value;
      }
      return inputs;
    },

    async toggleFavorited() {
      if (!this.page) return;
      const next = !this.isFavorited;
      try {
        const result = await window.apiService.setPageFavorited(
          this.page.uuid,
          next
        );
        if (result.success && result.data) {
          this.page = { ...this.page, ...result.data };
          // The left-nav Favorites list listens for this and refetches.
          document.dispatchEvent(new CustomEvent("favorites:changed"));
        } else {
          this.$parent?.addToast?.("failed to update favorite", "error");
        }
      } catch (error) {
        console.error("failed to toggle favorite:", error);
        this.$parent?.addToast?.("failed to update favorite", "error");
      } finally {
        this.closePageMenu();
      }
    },

    closeShareModal() {
      this.shareModalOpen = false;
      this.shareSavingMode = null;
      this.shareLinkCopied = false;
    },

    async setShareMode(mode) {
      if (!this.page || this.shareSavingMode) return;
      if (mode === this.shareMode) return;

      this.shareSavingMode = mode;
      try {
        const result = await window.apiService.setPageShareMode(
          this.page.uuid,
          mode
        );
        if (result.success && result.data) {
          // Patch the local page object so the modal reflects the new mode
          // and (when toggling on) the freshly-issued share_token.
          this.page = { ...this.page, ...result.data };
          this.shareLinkCopied = false;
        } else {
          this.emitToast("failed to update share settings", "error");
        }
      } catch (error) {
        console.error("failed to set share mode:", error);
        this.$parent?.addToast?.("failed to update share settings", "error");
      } finally {
        this.shareSavingMode = null;
      }
    },

    async copyShareLink() {
      if (!this.shareUrl) return;

      const markCopied = () => {
        this.shareLinkCopied = true;
        // Reset the "copied!" affordance so the button is clickable again
        // if the user comes back to it later.
        setTimeout(() => {
          this.shareLinkCopied = false;
        }, 2000);
      };

      // navigator.clipboard is only available in secure contexts (HTTPS or
      // localhost). Fall back to selecting the input + execCommand so the
      // button still works on non-HTTPS deploys / private network IPs.
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(this.shareUrl);
          markCopied();
          return;
        }
      } catch (error) {
        console.warn("clipboard API failed, falling back:", error);
      }

      try {
        const input = this.$refs.shareLinkInput;
        if (!input) throw new Error("share link input not mounted");
        input.focus();
        input.select();
        input.setSelectionRange(0, input.value.length);
        const ok = document.execCommand("copy");
        // Leave the link selected so the user can hit Cmd/Ctrl+C if the
        // execCommand fallback also fails (e.g. browser blocked it).
        if (!ok) throw new Error("execCommand returned false");
        markCopied();
      } catch (error) {
        console.error("failed to copy share link:", error);
        this.$parent?.addToast?.(
          "could not copy automatically — press Cmd/Ctrl+C to copy the selected link",
          "error"
        );
      }
    },

    async deletePage() {
      if (!this.page) return;

      const confirmed = await window.appModals.confirm({
        title: `delete "${this.page.title}"?`,
        message:
          "this will also delete all blocks on the page. You can restore it from Trash within 30 days.",
        confirmLabel: "delete",
        destructive: true,
      });

      if (!confirmed) return;

      try {
        const wasTemplate = this.page.page_type === "template";
        const result = await window.apiService.deletePage(this.page.uuid);
        if (result.success) {
          this.closePageMenu();
          if (wasTemplate) {
            // The LeftNav templates list listens for this and refetches.
            document.dispatchEvent(new CustomEvent("templates:changed"));
          }
          // Back to today's daily note. The root route resolves the
          // date itself, so this doesn't re-pin the URL to a day.
          window.location.href = "/knowledge/";
        } else {
          this.emitToast("failed to delete page", "error");
        }
      } catch (error) {
        console.error("failed to delete page:", error);
        this.toastBlockError(error, "failed to delete page");
      }
    },

    async scheduleBlock(block, { clear = false } = {}) {
      if (!block) return;

      if (clear) {
        await this._submitSchedule(block, "", "", []);
        return;
      }

      this.captureSurfaceFocus(block);
      this.schedulePopoverBlock = block;
      this.schedulePopoverInitialDate =
        block.due_date || this._defaultScheduleDate();
      this.schedulePopoverInitialDueTime = block.due_time || "";
      this.schedulePopoverInitialReminders = block.pending_reminders || [];
      this.schedulePopoverOpen = true;
    },

    // Default due date for an unscheduled block. On a future daily page we
    // seed the page's own date — the user navigated to that day on purpose,
    // so a TODO they're scheduling almost certainly belongs on it, not
    // today. Today's/past daily pages and non-daily pages return "" so the
    // popover falls back to its own "today" default.
    _defaultScheduleDate() {
      if (!this.isDaily) return "";
      const pageDate = this.page?.date;
      if (!pageDate) return "";
      const now = new Date();
      const tzOffsetMs = now.getTimezoneOffset() * 60_000;
      const todayIso = new Date(now.getTime() - tzOffsetMs)
        .toISOString()
        .slice(0, 10);
      return pageDate > todayIso ? pageDate : "";
    },

    async onSchedulePopoverSave({ scheduledFor, dueTime, reminders }) {
      const bulk = this.schedulePopoverBulk;
      const bulkUuids = this.schedulePopoverBulkUuids;
      const block = this.schedulePopoverBlock;
      this.schedulePopoverOpen = false;
      this.schedulePopoverBlock = null;
      this.schedulePopoverBulk = false;
      this.schedulePopoverBulkUuids = [];
      if (bulk) {
        this._submitBulkSchedule(bulkUuids, scheduledFor, dueTime, reminders);
        return;
      }
      if (!block) return;
      this.resumeSurfaceFocus();
      this._submitSchedule(block, scheduledFor, dueTime, reminders);
    },

    onSchedulePopoverCancel() {
      this.schedulePopoverOpen = false;
      this.schedulePopoverBlock = null;
      this.schedulePopoverBulk = false;
      this.schedulePopoverBulkUuids = [];
      this.resumeSurfaceFocus();
    },

    openBlockChatPopover(block) {
      // Snapshot the block (uuid + content + asset + page_uuid) so the
      // popover doesn't keep a live reference into the page tree —
      // background reloads after a write tool fires would otherwise
      // mutate the same object the popover renders.
      if (!block) return;
      this.captureSurfaceFocus(block);
      this.blockChatPopoverBlock = {
        uuid: block.uuid,
        content: block.content || "",
        block_type: block.block_type || "bullet",
        page_uuid: block.page_uuid || this.page?.uuid || null,
        parent_uuid: block.parent?.uuid || null,
        asset: block.asset || null,
        created_at: block.created_at || null,
      };
      this.blockChatPopoverOpen = true;
    },

    closeBlockChatPopover() {
      this.blockChatPopoverOpen = false;
      this.blockChatPopoverBlock = null;
      this.resumeSurfaceFocus();
    },

    async _submitSchedule(block, scheduledFor, dueTime, reminders) {
      try {
        const result = await window.apiService.scheduleBlock(
          block.uuid,
          scheduledFor,
          dueTime,
          reminders
        );
        if (result.success) {
          let msg;
          const count = (reminders || []).length;
          if (!scheduledFor) {
            msg = "schedule cleared";
          } else if (count === 1) {
            const r = reminders[0];
            const formatted = window.formatTimeForUser?.(r.time) || r.time;
            const onDate = r.date !== scheduledFor ? ` on ${r.date}` : "";
            msg = `scheduled for ${scheduledFor} · remind${onDate} at ${formatted}`;
          } else if (count > 1) {
            msg = `scheduled for ${scheduledFor} · ${count} reminders`;
          } else {
            msg = `scheduled for ${scheduledFor}`;
          }
          this.$parent?.addToast?.(msg, "success");
          // Notify any embeds on the page that show this block so
          // they re-run their saved view — keeps the displayed
          // due date / time meta in sync without a manual
          // collapse-expand.
          this.broadcastBlockChanged(block.uuid);
          this._applyScheduleResult(block, result.data);
        } else {
          this.$parent?.addToast?.("failed to schedule block", "error");
        }
      } catch (err) {
        console.error("scheduleBlock failed:", err);
        this.$parent?.addToast?.("failed to schedule block", "error");
      }
    },

    // Patch the due / reminder fields in place rather than reloading the
    // page, since a reload rebuilds every block and would yank the caret
    // (and any unsaved keystrokes) out from under someone who went
    // straight back to typing. Only reload when nobody is editing, so
    // derived sections like scheduled-for-today still catch up.
    _applyScheduleResult(block, data) {
      const fields = [
        "due_at",
        "due_date",
        "due_time",
        "due_at_has_time",
        "pending_reminders",
        "pending_reminder_date",
        "pending_reminder_time",
      ];
      const local = this.getAllBlocks().find((b) => b.uuid === block.uuid);
      if (local && data) {
        fields.forEach((key) => {
          if (key in data) local[key] = data[key];
        });
      }
      if (!this.isEditingBlockOnPage()) {
        this.loadPage({ silent: true });
      }
    },

    async moveUndoneTodos() {
      if (!this.page) return;

      try {
        const targetDate = this.isDaily
          ? this.currentDate || this.page.date
          : null;
        const result = await window.apiService.moveUndoneTodos(targetDate);

        if (result.success) {
          this.closePageMenu();
          const movedCount = result.data.moved_count;
          const message = result.data.message;

          if (movedCount > 0) {
            this.$parent.addToast(
              `moved ${movedCount} undone TODOs to ${this.page.title}`,
              "success"
            );
            // Reload the page to show the moved todos
            await this.loadPage();
          } else {
            this.$parent.addToast(
              message || "no undone TODOs found to move",
              "info"
            );
          }
        } else {
          this.$parent.addToast("failed to move undone TODOs", "error");
        }
      } catch (error) {
        console.error("failed to move undone TODOs:", error);
        this.$parent.addToast("failed to move undone TODOs", "error");
      }
    },

    // Title editing methods
    startEditingTitle() {
      this.isEditingTitle = true;
      this.newTitle = this.page?.title || "";
      this.$nextTick(() => {
        const input = this.$refs.titleInput;
        if (input) {
          input.focus();
          input.select();
        }
      });
    },

    cancelEditingTitle() {
      this.isEditingTitle = false;
      this.newTitle = this.page?.title || "";
    },

    onWhiteboardPageUpdated(updatedPage) {
      if (this.page && updatedPage) {
        this.page.modified_at = updatedPage.modified_at;
      }
    },

    async updatePageTitle() {
      if (!this.page || !this.newTitle.trim()) {
        this.isEditingTitle = false;
        this.newTitle = this.page?.title || "";
        return;
      }

      try {
        const oldSlug = this.page.slug;
        const result = await window.apiService.updatePage(this.page.uuid, {
          title: this.newTitle.trim(),
        });

        if (result.success) {
          this.page.title = this.newTitle.trim();
          this.page.slug = result.data.slug;
          this.isEditingTitle = false;
          this.$parent.addToast("page title updated successfully", "success");

          // Redirect to new URL if slug changed
          if (oldSlug !== result.data.slug) {
            window.location.href = `/knowledge/page/${encodeURIComponent(result.data.slug)}/`;
          }
        } else {
          this.emitToast("failed to update page title", "error");
        }
      } catch (error) {
        console.error("failed to update page title:", error);
        this.toastBlockError(error, "failed to update page title");
      }
    },

    // Date navigation methods
    onDateChange() {
      if (this.selectedDate) {
        window.location.href = `/knowledge/page/${this.selectedDate}/`;
      }
    },

    // Shift a YYYY-MM-DD string by whole days in local time. Going
    // through a local Date (not Date.parse of the bare string, which
    // is UTC) keeps the result aligned with the user's calendar day.
    shiftDateString(dateStr, days) {
      const [year, month, day] = dateStr.split("-").map(Number);
      const date = new Date(year, month - 1, day + days);
      const m = String(date.getMonth() + 1).padStart(2, "0");
      const d = String(date.getDate()).padStart(2, "0");
      return `${date.getFullYear()}-${m}-${d}`;
    },

    openDatePicker(event) {
      // Wired on .title-left so the click is captured whether the user
      // hits the date text, the input padding, or the calendar glyph
      // painted on top via .title-left::after (pointer-events: none
      // doesn't always cooperate with all hit-test paths). The
      // favorite-toggle button lives in the same wrapper, so skip
      // those so the star keeps its own click semantics.
      if (event?.target?.closest?.(".page-favorite-toggle")) return;
      const input = this.$refs.dateInput;
      if (input && typeof input.showPicker === "function") {
        try {
          input.showPicker();
        } catch (_) {
          // showPicker throws on disabled/detached inputs; harmless.
        }
      }
    },

    initializeDateSelector() {
      if (this.isDaily && this.page?.date) {
        this.selectedDate = this.page.date;
      }
    },

    formatDate(dateString) {
      const [year, month, day] = dateString.split("-");
      const date = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
      return date.toLocaleDateString();
    },

    // Context management methods
    onBlockAddToContext(block) {
      this.$emit("block-add-to-context", block);
    },

    onBlockRemoveFromContext(blockId) {
      this.$emit("block-remove-from-context", blockId);
    },

    // Markdown list paste handling
    parseMarkdownList(text) {
      if (!text) return [];

      const lines = text.replace(/\r\n?/g, "\n").split("\n");
      const items = [];
      let sawFirstNonEmpty = false;

      // Code fence state
      let codeFenceOpen = false;
      let codeFenceIndentStr = "";
      let codeFenceIndent = 0;
      let codeFenceLang = "";
      let codeFenceLines = [];

      const finishCodeFence = () => {
        // Strip the fence's leading whitespace from each collected line
        const stripped = codeFenceLines.map((l) =>
          l.startsWith(codeFenceIndentStr)
            ? l.slice(codeFenceIndentStr.length)
            : l
        );
        const item = {
          indent: codeFenceIndent,
          content: stripped.join("\n"),
          blockType: "code",
        };
        if (codeFenceLang) item.language = codeFenceLang;
        items.push(item);
        codeFenceOpen = false;
        codeFenceIndentStr = "";
        codeFenceIndent = 0;
        codeFenceLang = "";
        codeFenceLines = [];
      };

      for (const line of lines) {
        // Check for fence markers (``` optionally followed by a language)
        const fenceMatch = line.match(/^([ \t]*)```(.*)$/);

        if (codeFenceOpen) {
          if (fenceMatch) {
            // Closing fence — regardless of language suffix
            finishCodeFence();
          } else {
            codeFenceLines.push(line);
          }
          continue;
        }

        if (fenceMatch) {
          // Opening fence — accept this as the start of a list-style paste
          // even when no bullet has been seen yet, so a bare ```lang
          // fenced block (e.g. ```mermaid) round-trips into a code block.
          const leading = fenceMatch[1];
          codeFenceOpen = true;
          codeFenceIndentStr = leading;
          codeFenceIndent = leading.replace(/\t/g, "  ").length;
          codeFenceLang = fenceMatch[2].trim();
          codeFenceLines = [];
          sawFirstNonEmpty = true;
          continue;
        }

        if (!line.trim()) continue;

        const leadingMatch = line.match(/^[ \t]*/);
        const leading = leadingMatch ? leadingMatch[0] : "";
        const rest = line.slice(leading.length);

        // Normalize tabs to 2 spaces for indent calculation
        const indent = leading.replace(/\t/g, "  ").length;

        const unorderedMatch = rest.match(/^([-*+])\s+(.*)$/);
        const orderedMatch = rest.match(/^\d+[.)]\s+(.*)$/);

        let content = null;
        if (unorderedMatch) {
          content = unorderedMatch[2];
        } else if (orderedMatch) {
          content = orderedMatch[1];
        } else {
          // Only intercept pastes that start with a list item; if the first
          // non-empty line isn't a list item, defer to native paste behavior.
          if (!sawFirstNonEmpty) return [];
          // A non-bulleted line after a list item is a lazy continuation
          // of that item's content, not a dropped line — mirrors how
          // serializeBlockToMarkdown exports a block's embedded newlines
          // as unindented, unbulleted lines directly under its `- ` line,
          // so a multi-line block (e.g. `key:: value` properties each on
          // their own line) round-trips through copy → paste unchanged.
          if (items.length > 0) {
            items[items.length - 1].content += `\n${rest}`;
          }
          continue;
        }

        sawFirstNonEmpty = true;

        let blockType = "bullet";
        const taskMatch = content.match(/^\[([ xX])\]\s*(.*)$/);
        if (taskMatch) {
          blockType = taskMatch[1].toLowerCase() === "x" ? "done" : "todo";
          const prefix = blockType === "done" ? "DONE" : "TODO";
          content = taskMatch[2].trim() ? `${prefix} ${taskMatch[2]}` : prefix;
        }

        items.push({ indent, content, blockType });
      }

      // Unterminated fence at EOF — still flush as a code block
      if (codeFenceOpen) finishCodeFence();

      return items;
    },

    buildBlockTree(items) {
      if (!items.length) return [];

      const uniqueIndents = [...new Set(items.map((i) => i.indent))].sort(
        (a, b) => a - b
      );
      const indentToLevel = new Map(
        uniqueIndents.map((indent, idx) => [indent, idx])
      );

      const roots = [];
      const stack = [];

      for (const item of items) {
        const level = indentToLevel.get(item.indent);
        const node = {
          content: item.content,
          blockType: item.blockType,
          language: item.language || null,
          children: [],
        };

        while (stack.length && stack[stack.length - 1].level >= level) {
          stack.pop();
        }

        if (stack.length === 0) {
          roots.push(node);
        } else {
          stack[stack.length - 1].node.children.push(node);
        }

        stack.push({ node, level });
      }

      return roots;
    },

    async createBlockFromTree(node, parentUuid, order) {
      if (!this.page) return null;

      const payload = {
        page: this.page.uuid,
        content: node.content,
        parent: parentUuid,
        block_type: node.blockType,
        content_type: "text",
        order: order,
      };
      if (node.blockType === "code" && node.language) {
        payload.properties = { language: node.language };
      }

      const result = await window.apiService.createBlock(payload);

      if (!result.success) return null;

      const createdUuid = result.data.uuid;

      for (let i = 0; i < node.children.length; i++) {
        await this.createBlockFromTree(node.children[i], createdUuid, i);
      }

      return createdUuid;
    },

    // ---- Web archive helpers --------------------------------------------
    isBareUrl(text) {
      if (!text) return false;
      // Single token, http(s), no whitespace. Strict so inline URLs in text
      // don't accidentally trigger capture on paste.
      return /^https?:\/\/[^\s<>"']+$/i.test(text);
    },

    // Block-level failures surface as toasts; this.error is reserved
    // for page-load failures, because the error state replaces the
    // entire page render. A 400 carries a user-facing message (an
    // unknown {{token}} naming the vocabulary, a broken {{count:}}
    // query, a validation error) — show it verbatim over the fallback.
    toastBlockError(error, fallback) {
      const specific =
        error &&
        error.status === 400 &&
        error.message &&
        error.message !== "Request failed";
      this.emitToast(specific ? error.message : fallback, "error", 6000);
    },

    emitToast(message, type = "info", duration = 4000) {
      document.dispatchEvent(
        new CustomEvent("brainspread:toast", {
          detail: { message, type, duration },
        })
      );
    },

    // Pull a File out of a ClipboardEvent if there is one. Items come in
    // two flavours: DataTransferItemList (most browsers, including for
    // screenshots) and FileList (drag-drop, some older paths). Items
    // includes plain text/html too, so filter to "file" kind.
    extractClipboardFile(clipboardData) {
      if (clipboardData.items && clipboardData.items.length) {
        for (const item of clipboardData.items) {
          if (item.kind === "file") {
            const f = item.getAsFile();
            if (f) return f;
          }
        }
      }
      if (clipboardData.files && clipboardData.files.length) {
        return clipboardData.files[0];
      }
      return null;
    },

    // Map an asset's file_type onto Block.content_type so the rendering
    // code knows how to lay it out.
    contentTypeForAsset(asset) {
      switch (asset?.file_type) {
        case "image":
          return "image";
        case "video":
          return "video";
        case "audio":
          return "audio";
        default:
          return "file";
      }
    },

    // Upload a file and attach the resulting Asset to `block`. If the
    // block is empty, the asset replaces it; otherwise we insert a new
    // block right after as a sibling.
    async attachFileToBlock(block, file) {
      const toastId = this.emitToast(`uploading ${file.name || "file"}…`);
      try {
        const res = await window.apiService.uploadAsset(file, {
          assetType: "block_attachment",
        });
        if (!res.success || !res.data) {
          throw new Error("upload failed");
        }
        const asset = res.data;
        const blockIsEmpty = !block.content || block.content.trim() === "";
        if (blockIsEmpty) {
          const updateResult = await window.apiService.updateBlock(block.uuid, {
            asset: asset.uuid,
            content_type: this.contentTypeForAsset(asset),
          });
          if (!updateResult.success) throw new Error("attach failed");
          await this.loadPage({ silent: true });
        } else {
          await this.attachFileToNewBlockAfter(block, asset);
        }
      } catch (e) {
        this.emitToast(e.message || "upload failed", "error");
      } finally {
        void toastId;
      }
    },

    // Create a new sibling block right after `anchorBlock` carrying the
    // freshly-uploaded asset. Mirrors the shift-and-insert dance already
    // used by the markdown-list paste path.
    async attachFileToNewBlockAfter(anchorBlock, asset) {
      const parentUuid = anchorBlock.parent ? anchorBlock.parent.uuid : null;
      const siblings = anchorBlock.parent
        ? anchorBlock.parent.children
        : this.directBlocks;

      const blocksToShift = siblings.filter(
        (b) => b.uuid !== anchorBlock.uuid && b.order > anchorBlock.order
      );
      if (blocksToShift.length > 0) {
        const reorderPayload = blocksToShift.map((b) => ({
          uuid: b.uuid,
          order: b.order + 1,
        }));
        const reorderResult =
          await window.apiService.reorderBlocks(reorderPayload);
        if (!reorderResult.success) throw new Error("failed to reorder blocks");
      }

      const createResult = await window.apiService.createBlock({
        page: this.page.uuid,
        parent: parentUuid,
        order: anchorBlock.order + 1,
        content: "",
        content_type: this.contentTypeForAsset(asset),
        asset: asset.uuid,
      });
      if (!createResult.success) throw new Error("failed to create block");
      await this.loadPage({ silent: true });
    },

    // Drag-drop entrypoint. The block template attaches @drop to the
    // block's outer wrapper and lets the browser's default dragover keep
    // the drop target alive. Only the first dropped file is used; this
    // matches how paste works and keeps the UX predictable.
    async onBlockDrop(event, block) {
      const files = event.dataTransfer?.files;
      if (!files || files.length === 0) return;
      event.preventDefault();
      await this.attachFileToBlock(block, files[0]);
    },

    // Hidden-input fallback for the explicit "attach" affordance in the
    // block popover. The popover opens the picker; the input's @change
    // funnels back through here.
    async onBlockAttachPick(event, block) {
      const files = event.target?.files;
      if (!files || files.length === 0) return;
      try {
        await this.attachFileToBlock(block, files[0]);
      } finally {
        // Reset so picking the same file twice still fires @change.
        event.target.value = "";
      }
    },

    async handleUrlPaste(block, url) {
      // Only called for an empty block: promote it to an embed in place.
      // (Pasting a URL into a non-empty block is handled as a plain text
      // paste by onBlockPaste and never reaches here.)
      try {
        const result = await window.apiService.updateBlock(block.uuid, {
          content: url,
          content_type: "embed",
          media_url: url,
        });
        if (!result.success) throw new Error("update block failed");
        block.content = url;
        block._baseContent =
          result.data && result.data.content !== undefined
            ? result.data.content
            : url;
        block.content_type = "embed";
        block.media_url = url;
        // Keep the user in the block, focused in the embed's label field.
        // The block was being edited as plain text, so flipping straight
        // to an editing embed swaps one focused textarea for another and
        // the old one's blur tears down edit mode mid-flight. Instead drop
        // out of edit mode first (rendering the embed's static label, fully
        // removing the plain textarea), then re-enter on the next tick. That
        // clean false->true isEditing transition focuses the label field and
        // lets BlockComponent's watcher swap the raw URL for the empty
        // "label this link…" placeholder — the same path as clicking an
        // embed's label to rename it.
        //
        // isNavigating makes the plain textarea's teardown blur bail out of
        // stopEditing (same guard block-to-block navigation uses); otherwise
        // its async save would race the watcher and repopulate the label
        // with the raw URL just after we cleared it.
        this.isNavigating = true;
        block.isEditing = false;
        this.$nextTick(() => {
          this.startEditing(block);
        });
        // Archiving is opt-in - user clicks "archive" on the embed card.
      } catch (error) {
        console.error("url paste failed:", error);
        this.emitToast("could not save URL", "error");
      }
    },

    async handleUrlDrop(event) {
      // Accept URLs from browser drag-drop AND file drops at the page
      // level. File drops create a new block at the bottom carrying the
      // attached asset; per-block drops route through onBlockDrop instead.
      const dt = event.dataTransfer;
      if (!dt) return;

      if (dt.files && dt.files.length > 0) {
        event.preventDefault();
        await this.handlePageFileDrop(dt.files[0]);
        return;
      }

      let url = dt.getData("text/uri-list") || dt.getData("text/plain") || "";
      url = (url || "").split(/[\r\n]/)[0].trim();
      if (!this.isBareUrl(url)) return;

      event.preventDefault();

      try {
        const newOrder = this.getNextOrder(null);
        const createResult = await window.apiService.createBlock({
          page: this.page.uuid,
          parent: null,
          content: url,
          content_type: "embed",
          block_type: "bullet",
          media_url: url,
          order: newOrder,
        });
        if (!createResult.success) throw new Error("create block failed");
        // Archiving is opt-in - user clicks "archive" on the embed card.
        await this.loadPage({ silent: true });
      } catch (error) {
        console.error("url drop failed:", error);
        this.emitToast("could not save dropped URL", "error");
      }
    },

    async handlePageFileDrop(file) {
      const toastId = this.emitToast(`uploading ${file.name || "file"}…`);
      try {
        const res = await window.apiService.uploadAsset(file, {
          assetType: "block_attachment",
        });
        if (!res.success || !res.data) throw new Error("upload failed");
        const asset = res.data;
        const newOrder = this.getNextOrder(null);
        const createResult = await window.apiService.createBlock({
          page: this.page.uuid,
          parent: null,
          content: "",
          content_type: this.contentTypeForAsset(asset),
          asset: asset.uuid,
          order: newOrder,
        });
        if (!createResult.success) throw new Error("create block failed");
        await this.loadPage({ silent: true });
      } catch (e) {
        this.emitToast(e.message || "upload failed", "error");
      } finally {
        void toastId;
      }
    },

    handleUrlDragOver(event) {
      const dt = event.dataTransfer;
      if (!dt) return;
      // Claim the event for URLs (keep existing behavior) AND for files,
      // so the browser doesn't show "drop disallowed" while the user is
      // mid-drag. Plain text drags inside the page still pass through.
      const hasUrl =
        dt.types &&
        (Array.from(dt.types).includes("text/uri-list") ||
          Array.from(dt.types).includes("text/plain"));
      const hasFile = dt.types && Array.from(dt.types).includes("Files");
      if (hasUrl || hasFile) {
        event.preventDefault();
      }
    },

    async triggerWebArchiveCapture(blockUuid, url) {
      const toastId = this.emitToast(`archiving ${url}…`);
      try {
        const result = await window.apiService.captureWebArchive(
          blockUuid,
          url
        );
        if (!result.success) {
          this.emitToast("archive capture failed", "error");
          return;
        }
        // Poll for completion. Capture usually finishes in 2-5s; give up
        // after ~30s so a slow site doesn't spin the UI forever.
        const finalStatus = await this.pollWebArchiveUntilDone(blockUuid);
        // Let open BlockComponents refresh their cached archive state so
        // the "view archive" button lights up without a page reload.
        document.dispatchEvent(
          new CustomEvent("brainspread:archive-updated", {
            detail: { blockUuid, status: finalStatus },
          })
        );
        if (finalStatus === "ready") {
          this.emitToast("archive saved", "success", 3000);
          await this.loadPage({ silent: true });
        } else if (finalStatus === "failed") {
          this.emitToast("archive capture failed", "error");
        }
        // "pending"/"in_progress" fall through - user can reload later.
      } catch (error) {
        console.error("capture web archive failed:", error);
        this.emitToast("archive capture failed", "error");
      }
      // toastId currently unused by app.js (auto-dismiss by duration), kept
      // for when we add dismissal-by-id support.
      void toastId;
    },

    async pollWebArchiveUntilDone(
      blockUuid,
      { maxAttempts = 15, intervalMs = 2000 } = {}
    ) {
      for (let i = 0; i < maxAttempts; i++) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
        try {
          const result = await window.apiService.getWebArchive(blockUuid);
          if (result && result.success && result.data) {
            const status = result.data.status;
            if (status === "ready" || status === "failed") return status;
          }
        } catch (error) {
          // 404 while we wait for the row to settle - just keep trying.
          console.debug("web archive poll error", error);
        }
      }
      return "pending";
    },

    handleRequestArchive(event) {
      const detail = event?.detail || {};
      if (!detail.blockUuid || !detail.url) return;
      this.triggerWebArchiveCapture(detail.blockUuid, detail.url);
    },

    async onBlockPaste(event, block) {
      const clipboardData = event.clipboardData || window.clipboardData;
      if (!clipboardData) return;

      // Image / file paste. Screenshots and copy-image-from-browser land in
      // clipboardData.items as type "image/*" with no plain-text counterpart;
      // bare-text-attached-files land in .files. Take whichever we find.
      const file = this.extractClipboardFile(clipboardData);
      if (file) {
        event.preventDefault();
        await this.attachFileToBlock(block, file);
        return;
      }

      const text = clipboardData.getData("text/plain");
      if (!text) return;

      // URL paste gets first shot, but only into an empty block: there we
      // promote the block to an embed in place. Pasting a URL into a block
      // that already has content should behave like an ordinary paste -
      // drop the URL text in at the cursor, don't hijack it into an embed
      // (or a stray sibling block).
      const trimmed = text.trim();
      const blockIsEmptyForUrl = !block.content || block.content.trim() === "";
      if (this.isBareUrl(trimmed) && blockIsEmptyForUrl) {
        event.preventDefault();
        await this.handleUrlPaste(block, trimmed);
        return;
      }

      const items = this.parseMarkdownList(text);
      if (items.length === 0) return;

      event.preventDefault();

      const tree = this.buildBlockTree(items);
      if (tree.length === 0) return;

      try {
        const blockIsEmpty = !block.content || block.content.trim() === "";
        const parentUuid = block.parent ? block.parent.uuid : null;
        const siblings = block.parent
          ? block.parent.children
          : this.directBlocks;

        if (blockIsEmpty) {
          // Use current block as first item, insert remaining roots as siblings
          const firstItem = tree[0];
          const remainingRoots = tree.slice(1);

          // Shift subsequent siblings by the number of additional root items
          if (remainingRoots.length > 0) {
            const blocksToShift = siblings.filter(
              (b) => b.uuid !== block.uuid && b.order > block.order
            );
            if (blocksToShift.length > 0) {
              const reorderPayload = blocksToShift.map((b) => ({
                uuid: b.uuid,
                order: b.order + remainingRoots.length,
              }));
              const reorderResult =
                await window.apiService.reorderBlocks(reorderPayload);
              if (!reorderResult.success) {
                throw new Error("failed to reorder blocks");
              }
            }
          }

          // Update current block with first item content and block_type
          const updatePayload = {
            content: firstItem.content,
            block_type: firstItem.blockType,
            parent: parentUuid,
          };
          if (firstItem.blockType === "code" && firstItem.language) {
            updatePayload.properties = { language: firstItem.language };
          }
          const updateResult = await window.apiService.updateBlock(
            block.uuid,
            updatePayload
          );
          if (!updateResult.success) {
            throw new Error("failed to update block");
          }

          // Create children of first item under current block
          for (let i = 0; i < firstItem.children.length; i++) {
            await this.createBlockFromTree(
              firstItem.children[i],
              block.uuid,
              i
            );
          }

          // Create remaining roots as siblings after current block
          for (let i = 0; i < remainingRoots.length; i++) {
            await this.createBlockFromTree(
              remainingRoots[i],
              parentUuid,
              block.order + 1 + i
            );
          }
        } else {
          // Insert all root items as siblings after current block
          const blocksToShift = siblings.filter(
            (b) => b.uuid !== block.uuid && b.order > block.order
          );
          if (blocksToShift.length > 0) {
            const reorderPayload = blocksToShift.map((b) => ({
              uuid: b.uuid,
              order: b.order + tree.length,
            }));
            const reorderResult =
              await window.apiService.reorderBlocks(reorderPayload);
            if (!reorderResult.success) {
              throw new Error("failed to reorder blocks");
            }
          }

          for (let i = 0; i < tree.length; i++) {
            await this.createBlockFromTree(
              tree[i],
              parentUuid,
              block.order + 1 + i
            );
          }
        }

        await this.loadPage({ silent: true });
      } catch (error) {
        console.error("failed to paste markdown list:", error);
        this.toastBlockError(error, "failed to paste markdown list");
      }
    },

    // Block selection (Cmd+A escalation) and markdown copy
    isBlockSelected(uuid) {
      return this.selectedBlockUuids.has(uuid);
    },

    collectSubtreeUuids(block, out) {
      out.add(block.uuid);
      if (block.children) {
        for (const child of block.children) {
          this.collectSubtreeUuids(child, out);
        }
      }
    },

    computeSelectionUuids(anchorUuid, level) {
      const anchor = this.getAllBlocks().find((b) => b.uuid === anchorUuid);
      if (!anchor) return { uuids: new Set(), reachedPage: false };

      let scope = anchor;
      for (let i = 0; i < level; i++) {
        if (!scope.parent) {
          const uuids = new Set();
          for (const b of this.directBlocks) {
            this.collectSubtreeUuids(b, uuids);
          }
          return { uuids, reachedPage: true };
        }
        scope = scope.parent;
      }

      const uuids = new Set();
      this.collectSubtreeUuids(scope, uuids);
      // If the scope is a root block and its subtree already covers all
      // direct blocks, flag as reachedPage so next escalation is a no-op.
      const reachedPage =
        !scope.parent &&
        this.directBlocks.length === 1 &&
        this.directBlocks[0].uuid === scope.uuid;
      return { uuids, reachedPage };
    },

    setBlockSelection(anchorBlock, level) {
      const { uuids } = this.computeSelectionUuids(anchorBlock.uuid, level);
      this.selectionAnchorUuid = anchorBlock.uuid;
      this.selectionLevel = level;
      this.selectedBlockUuids = uuids;
    },

    clearBlockSelection() {
      if (!this.selectionAnchorUuid && this.selectedBlockUuids.size === 0) {
        return;
      }
      this.selectionAnchorUuid = null;
      this.selectionLevel = 0;
      this.selectedBlockUuids = new Set();
    },

    expandBlockSelection() {
      if (!this.selectionAnchorUuid) return false;
      const nextLevel = this.selectionLevel + 1;
      const { uuids, reachedPage } = this.computeSelectionUuids(
        this.selectionAnchorUuid,
        nextLevel
      );
      // If the computed selection didn't change size or we hit the page,
      // stop escalating.
      if (
        uuids.size === this.selectedBlockUuids.size &&
        [...uuids].every((u) => this.selectedBlockUuids.has(u))
      ) {
        return false;
      }
      this.selectionLevel = nextLevel;
      this.selectedBlockUuids = uuids;
      if (reachedPage) {
        // Mark level so future expansions don't try to go higher
        this.selectionLevel = nextLevel;
      }
      return true;
    },

    handleSelectionKeydown(event) {
      const isCmdA =
        (event.metaKey || event.ctrlKey) &&
        (event.key === "a" || event.key === "A");
      if (!isCmdA) return;
      if (event.shiftKey || event.altKey) return;

      const active = document.activeElement;
      const tag = active?.tagName;

      // Don't hijack inside non-block inputs/textareas (e.g. page title, chat)
      if (tag === "INPUT") return;
      const isBlockTextarea =
        tag === "TEXTAREA" && active.classList.contains("block-content");

      if (tag === "TEXTAREA" && !isBlockTextarea) return;

      if (isBlockTextarea) {
        const isEmpty = active.value.length === 0;
        const isFullySelected =
          active.selectionStart === 0 &&
          active.selectionEnd === active.value.length &&
          active.value.length > 0;
        if (!isEmpty && !isFullySelected) {
          // Let native Cmd+A select all text in the textarea first
          return;
        }
        // Escalate: select the current block + its descendants
        const wrapper = active.closest("[data-block-uuid]");
        if (!wrapper) return;
        const uuid = wrapper.dataset.blockUuid;
        const block = this.getAllBlocks().find((b) => b.uuid === uuid);
        if (!block) return;
        event.preventDefault();
        if (block.isEditing) block.isEditing = false;
        active.blur();
        this.setBlockSelection(block, 0);
        return;
      }

      if (this.selectionAnchorUuid) {
        event.preventDefault();
        this.expandBlockSelection();
        return;
      }
    },

    serializeBlockToMarkdown(block, depth, lines) {
      const indent = "  ".repeat(depth);

      if (block.block_type === "code") {
        const lang = block.properties?.language || "";
        lines.push(`${indent}\`\`\`${lang}`);
        const codeLines = (block.content || "").split("\n");
        for (const cl of codeLines) {
          lines.push(`${indent}${cl}`);
        }
        lines.push(`${indent}\`\`\``);
      } else {
        let content = block.content || "";
        let prefix = "- ";
        if (block.block_type === "todo") {
          content = content.replace(/^TODO\s*:?\s*/i, "");
          prefix = "- [ ] ";
        } else if (block.block_type === "done") {
          content = content.replace(/^DONE\s*:?\s*/i, "");
          prefix = "- [x] ";
        }
        lines.push(`${indent}${prefix}${content}`);
      }

      if (block.children) {
        for (const child of block.children) {
          if (this.selectedBlockUuids.has(child.uuid)) {
            this.serializeBlockToMarkdown(child, depth + 1, lines);
          }
        }
      }
    },

    serializeSelectedBlocksAsMarkdown() {
      if (this.selectedBlockUuids.size === 0) return "";
      // Find "top" blocks in selection — blocks whose parent is not selected
      const topBlocks = [];
      const walk = (blocks) => {
        for (const b of blocks) {
          if (this.selectedBlockUuids.has(b.uuid)) {
            const parentSelected =
              b.parent && this.selectedBlockUuids.has(b.parent.uuid);
            if (!parentSelected) topBlocks.push(b);
          }
          if (b.children?.length) walk(b.children);
        }
      };
      walk(this.directBlocks);

      const lines = [];
      for (const b of topBlocks) {
        this.serializeBlockToMarkdown(b, 0, lines);
      }
      return lines.join("\n");
    },

    handleSelectionCopy(event) {
      if (this.selectedBlockUuids.size === 0) return;
      const active = document.activeElement;
      // Don't hijack copy when user is inside a textarea/input with text selected
      if (
        active &&
        (active.tagName === "TEXTAREA" || active.tagName === "INPUT") &&
        active.selectionStart !== active.selectionEnd
      ) {
        return;
      }
      const markdown = this.serializeSelectedBlocksAsMarkdown();
      if (!markdown) return;
      event.preventDefault();
      event.clipboardData.setData("text/plain", markdown);
    },

    // Click + Shift-click selects a contiguous range of blocks in document
    // order; Cmd/Ctrl-click toggles a single block in/out of the selection.
    // While in selection mode, plain clicks also toggle. Returns true when
    // the click was consumed for selection so callers can skip starting an
    // edit. Plain clicks outside selection mode return false.
    handleBlockSelectClick(block, event) {
      if (!event) return false;

      // The first block touched in a selection becomes the anchor for any
      // subsequent shift-click range expansion.
      if (event.shiftKey && this.selectionAnchorUuid) {
        const all = this.getAllBlocks();
        const anchorIdx = all.findIndex(
          (b) => b.uuid === this.selectionAnchorUuid
        );
        const targetIdx = all.findIndex((b) => b.uuid === block.uuid);
        if (anchorIdx === -1 || targetIdx === -1) return false;
        const [start, end] =
          anchorIdx <= targetIdx
            ? [anchorIdx, targetIdx]
            : [targetIdx, anchorIdx];
        const uuids = new Set();
        for (let i = start; i <= end; i++) uuids.add(all[i].uuid);
        this.selectedBlockUuids = uuids;
        this.selectionLevel = 0;
        this.blurActiveEditor();
        return true;
      }

      if (event.shiftKey) {
        // No anchor yet — treat shift-click like a fresh anchor click.
        this.selectionAnchorUuid = block.uuid;
        this.selectionLevel = 0;
        this.selectedBlockUuids = new Set([block.uuid]);
        this.blurActiveEditor();
        return true;
      }

      if (event.metaKey || event.ctrlKey || this.selectionMode) {
        const next = new Set(this.selectedBlockUuids);
        if (next.has(block.uuid)) {
          next.delete(block.uuid);
        } else {
          next.add(block.uuid);
        }
        this.selectedBlockUuids = next;
        if (next.size === 0) {
          this.selectionAnchorUuid = null;
        } else if (
          !this.selectionAnchorUuid ||
          !next.has(this.selectionAnchorUuid)
        ) {
          this.selectionAnchorUuid = block.uuid;
        }
        this.selectionLevel = 0;
        this.blurActiveEditor();
        return true;
      }

      return false;
    },

    blurActiveEditor() {
      const active = document.activeElement;
      if (
        active &&
        active.tagName === "TEXTAREA" &&
        active.classList.contains("block-content")
      ) {
        active.blur();
      }
    },

    handleBulkDeleteSelected() {
      this.bulkDeleteSelected();
    },

    handleBulkMoveSelectedToToday() {
      this.bulkMoveSelectedToToday();
    },

    enterSelectionMode() {
      this.selectionMode = true;
      this.closePageMenu();
    },

    exitSelectionMode() {
      this.selectionMode = false;
      this.clearBlockSelection();
    },

    toggleSelectionMode() {
      if (this.selectionMode) {
        this.exitSelectionMode();
      } else {
        this.enterSelectionMode();
      }
    },

    async bulkDeleteSelected() {
      const uuids = [...this.selectedBlockUuids];
      if (uuids.length === 0) {
        this.$parent?.addToast?.("no blocks selected", "info");
        return;
      }

      const plural = uuids.length === 1 ? "" : "s";
      const confirmed = await window.appModals.confirm({
        title: `delete ${uuids.length} block${plural}?`,
        message:
          "this also deletes any child blocks. You can restore them from Trash within 30 days.",
        confirmLabel: "delete",
        destructive: true,
      });
      if (!confirmed) return;

      try {
        const result = await window.apiService.bulkDeleteBlocks(uuids);
        if (!result || !result.success) {
          throw new Error("bulk delete failed");
        }
        const count = result.data?.deleted_count ?? uuids.length;
        this.$parent?.addToast?.(
          `deleted ${count} block${count === 1 ? "" : "s"}`,
          "success"
        );
        // See deleteBlock() — LeftNav's Trash section only refetches on
        // this event, not on its own.
        document.dispatchEvent(new CustomEvent("trash:changed"));
        this.clearBlockSelection();
        await this.loadPage({ silent: true });
      } catch (error) {
        console.error("failed to bulk-delete blocks:", error);
        this.$parent?.addToast?.("failed to delete selected blocks", "error");
      }
    },

    async bulkMoveSelectedToToday() {
      const uuids = [...this.selectedBlockUuids];
      if (uuids.length === 0) {
        this.$parent?.addToast?.("no blocks selected", "info");
        return;
      }

      try {
        const result = await window.apiService.bulkMoveBlocks(uuids);
        if (!result || !result.success) {
          throw new Error("bulk move failed");
        }
        const moved = result.data?.moved_count ?? 0;
        const targetTitle = result.data?.target_page?.title || "today";
        if (moved > 0) {
          this.$parent?.addToast?.(
            `moved ${moved} block${moved === 1 ? "" : "s"} to ${targetTitle}`,
            "success"
          );
        } else {
          this.$parent?.addToast?.(
            "selected blocks already on the target page",
            "info"
          );
        }
        this.clearBlockSelection();
        await this.loadPage({ silent: true });
      } catch (error) {
        console.error("failed to bulk-move blocks:", error);
        this.$parent?.addToast?.("failed to move selected blocks", "error");
      }
    },

    async bulkMoveSelectedToPage() {
      // Reuse the shared page-picker (same one openMovePagePicker uses
      // for single-block moves) so users only have to learn one page
      // typeahead. Bail out gracefully if it isn't mounted.
      const uuids = [...this.selectedBlockUuids];
      if (uuids.length === 0) {
        this.$parent?.addToast?.("no blocks selected", "info");
        return;
      }
      if (!window.appModals?.pickPage) {
        console.error("appModals.pickPage is not available");
        return;
      }

      const selected = new Set(uuids);
      const blocks = this.getAllBlocks().filter((b) => selected.has(b.uuid));
      const targetPage = await window.appModals.pickPage({
        title: "move selected blocks to page",
        placeholder: "search pages…",
        confirmLabel: "move",
        // Same tag-first ranking as the single-block move, pooled across
        // the selection — a page tagged by several of the selected blocks
        // outranks one tagged by a single block.
        suggestedPages: window.suggestedPagesFromBlockTags(blocks),
        suggestedLabel: "tagged",
      });
      if (!targetPage) return;

      try {
        const result = await window.apiService.bulkMoveBlocksToPage(
          uuids,
          targetPage.uuid
        );
        if (!result || !result.success) {
          throw new Error(
            result?.errors?.non_field_errors?.[0] || "bulk move failed"
          );
        }
        const moved = result.data?.moved_count ?? 0;
        const targetTitle =
          targetPage.title || result.data?.target_page?.title || "page";
        if (moved > 0) {
          this.$parent?.addToast?.(
            `moved ${moved} block${moved === 1 ? "" : "s"} to ${targetTitle}`,
            "success"
          );
        } else {
          this.$parent?.addToast?.(
            "selected blocks already on the target page",
            "info"
          );
        }
        this.clearBlockSelection();
        await this.loadPage({ silent: true });
      } catch (error) {
        console.error("failed to bulk-move blocks to page:", error);
        this.$parent?.addToast?.(
          `failed to move selected blocks: ${error.message || error}`,
          "error"
        );
      }
    },

    async bulkMoveSelectedUnder() {
      // Bulk "move under…": nest every selected top block (and its
      // subtree) under a picked block. The backend skips any selected
      // block that contains the target inside its own subtree.
      const uuids = [...this.selectedBlockUuids];
      if (uuids.length === 0) {
        this.$parent?.addToast?.("no blocks selected", "info");
        return;
      }
      if (!window.appModals?.pickBlock) {
        console.error("appModals.pickBlock is not available");
        return;
      }

      const target = await window.appModals.pickBlock({
        title: "move selected under block",
        message: "selected blocks will nest under the pick:",
        placeholder: "search block content…",
        confirmLabel: "move",
        excludeUuids: uuids,
      });
      if (!target) return;

      try {
        const result = await window.apiService.bulkMoveBlocksToPage(
          uuids,
          null,
          target.uuid
        );
        if (!result || !result.success) {
          throw new Error(
            result?.errors?.non_field_errors?.[0] || "bulk move failed"
          );
        }
        const moved = result.data?.moved_count ?? 0;
        const targetTitle = result.data?.target_page?.title || "page";
        this.$parent?.addToast?.(
          moved > 0
            ? `moved ${moved} block${moved === 1 ? "" : "s"} under "${this.truncateForToast(target.content)}" on ${targetTitle}`
            : "selected blocks already there",
          moved > 0 ? "success" : "info"
        );
        this.clearBlockSelection();
        await this.loadPage({ silent: true });
      } catch (error) {
        console.error("failed to bulk-move blocks under target:", error);
        this.$parent?.addToast?.(
          `failed to move selected blocks: ${error.message || error}`,
          "error"
        );
      }
    },

    bulkScheduleSelected() {
      // Reuse the single-block schedule popover for the whole selection.
      // We snapshot the selected uuids now; the popover's save handler
      // routes back through _submitBulkSchedule once the user picks a date.
      const uuids = [...this.selectedBlockUuids];
      if (uuids.length === 0) {
        this.$parent?.addToast?.("no blocks selected", "info");
        return;
      }
      this.schedulePopoverBulk = true;
      this.schedulePopoverBulkUuids = uuids;
      this.schedulePopoverBlock = null;
      // No shared starting point across N blocks — let the popover default
      // to today rather than seeding from one block's existing schedule.
      this.schedulePopoverInitialDate = "";
      this.schedulePopoverInitialDueTime = "";
      this.schedulePopoverInitialReminders = [];
      this.schedulePopoverOpen = true;
    },

    async _submitBulkSchedule(uuids, scheduledFor, dueTime, reminders) {
      if (!uuids || uuids.length === 0) return;
      if (!scheduledFor) {
        this.$parent?.addToast?.("pick a date to schedule", "info");
        return;
      }
      try {
        const result = await window.apiService.bulkScheduleBlocks(
          uuids,
          scheduledFor,
          dueTime,
          reminders
        );
        if (!result || !result.success) {
          throw new Error(
            result?.errors?.non_field_errors?.[0] || "bulk schedule failed"
          );
        }
        const count = result.data?.updated_count ?? 0;
        let msg = `scheduled ${count} block${
          count === 1 ? "" : "s"
        } for ${scheduledFor}`;
        const reminderCount = (reminders || []).length;
        if (result.data?.reminder_set && reminderCount === 1) {
          const formatted =
            window.formatTimeForUser?.(reminders[0].time) || reminders[0].time;
          msg += ` · remind at ${formatted}`;
        } else if (result.data?.reminder_set && reminderCount > 1) {
          msg += ` · ${reminderCount} reminders each`;
        }
        this.$parent?.addToast?.(msg, "success");
        // Keep any embeds that surface these blocks in sync, same as the
        // single-block schedule path.
        uuids.forEach((uuid) => this.broadcastBlockChanged(uuid));
        this.clearBlockSelection();
        await this.loadPage({ silent: true });
      } catch (error) {
        console.error("failed to bulk-schedule blocks:", error);
        this.$parent?.addToast?.(
          `failed to schedule selected blocks: ${error.message || error}`,
          "error"
        );
      }
    },
  },

  template: `
    <div class="page-page">
      <!-- Loading State -->
      <div v-if="loading" class="loading">
        Loading page...
      </div>

      <!-- Error State -->
      <div v-if="error" class="error">
        {{ error }}
      </div>

      <!-- Whiteboard Page (full-screen tldraw) -->
      <div v-else-if="page && isWhiteboard" class="page-content page-content-whiteboard">
        <div class="page-header whiteboard-page-header">
          <div class="page-title-container page-header-flex">
            <div class="page-header-flex-left">
              <button
                type="button"
                class="page-favorite-toggle"
                :class="{ 'is-favorited': isFavorited }"
                @click="toggleFavorited"
                :title="isFavorited ? 'Remove from favorites' : 'Add to favorites'"
                :aria-pressed="isFavorited"
              >{{ isFavorited ? '★' : '☆' }}</button>
              <div v-if="!isEditingTitle" class="page-title-display">
                <h1 class="page-title-text" tabindex="0" role="button" aria-label="Edit page title" @click="startEditingTitle" @keydown.enter.prevent="startEditingTitle" @keydown.space.prevent="startEditingTitle">{{ page.title || 'Untitled Whiteboard' }}</h1>
              </div>
              <div v-else class="page-title-edit">
                <input
                  ref="titleInput"
                  v-model="newTitle"
                  @keyup.enter="updatePageTitle"
                  @keyup.escape="cancelEditingTitle"
                  class="form-control page-title-input"
                  placeholder="enter whiteboard title"
                />
                <button @click="updatePageTitle" class="btn btn-success save-title-btn" title="Save title">✓</button>
                <button @click="cancelEditingTitle" class="btn btn-outline cancel-title-btn" title="Cancel">✗</button>
              </div>
              <span class="page-type-badge">whiteboard</span>
            </div>
            <div class="page-actions">
              <div class="context-menu-container">
                <button @click="togglePageMenu" class="btn btn-outline context-menu-btn" title="Whiteboard options" :aria-expanded="showPageMenu" aria-haspopup="menu">⋮</button>
                <div v-if="showPageMenu" class="context-menu" @click.stop @keydown="handlePageMenuKeydown" role="menu">
                  <button @click="startEditingTitle" class="context-menu-item" role="menuitem">edit title</button>
                  <button @click="toggleFavorited" class="context-menu-item" role="menuitem">
                    <span class="context-menu-icon">★</span>
                    <span>{{ isFavorited ? 'unfavorite' : 'favorite' }}</span>
                  </button>
                  <button @click="deletePage" class="context-menu-item context-menu-danger" role="menuitem">delete whiteboard</button>
                </div>
              </div>
            </div>
          </div>
        </div>
        <Whiteboard :page="page" @page-updated="onWhiteboardPageUpdated" />
      </div>

      <!-- Page Content -->
      <div v-else-if="page" class="page-content">
        <!-- Page Header -->
        <div class="page-header">
          <div class="page-title-container">
            <!-- Daily Note Header -->
            <div v-if="isDaily" class="daily-note-title current-note page-header-flex">
              <div class="daily-nav">
                <button
                  type="button"
                  class="page-favorite-toggle"
                  :class="{ 'is-favorited': isFavorited }"
                  @click="toggleFavorited"
                  :title="isFavorited ? 'Remove from favorites' : 'Add to favorites'"
                  :aria-pressed="isFavorited"
                >{{ isFavorited ? '★' : '☆' }}</button>
                <a
                  :href="prevDayUrl"
                  class="daily-nav-btn"
                  title="Previous day"
                  aria-label="Go to previous day"
                >‹</a>
                <div class="title-left" @click="openDatePicker">
                  <input
                    ref="dateInput"
                    type="date"
                    v-model="selectedDate"
                    @change="onDateChange"
                    class="date-picker"
                    title="Navigate to date"
                  />
                </div>
                <a
                  :href="nextDayUrl"
                  class="daily-nav-btn"
                  title="Next day"
                  aria-label="Go to next day"
                >›</a>
                <!-- Trails the arrows rather than sitting between the
                     date and ›: weekday names vary in width, so placing
                     it inside the group would shift the next-day hit
                     target every time you page a day. -->
                <span v-if="dailyWeekday" class="daily-weekday">{{ dailyWeekday }}</span>
              </div>
              <div class="header-controls">
                <div class="context-menu-container page-sort-container">
                  <button @click="togglePageSortMenu" class="btn btn-outline context-menu-btn page-sort-btn" :class="{ 'is-active': isSortActive }" :title="'Sort blocks: ' + sortLabel" :aria-expanded="showPageSortMenu" aria-haspopup="menu">
                    <span class="page-sort-btn-icon" aria-hidden="true">⇅</span>
                    <span class="page-sort-btn-label">{{ isSortActive ? sortLabel : 'sort' }}</span>
                  </button>
                  <div v-if="showPageSortMenu" class="context-menu page-sort-menu" @click.stop @keydown="handlePageSortMenuKeydown" role="menu">
                    <template v-for="(opt, i) in pageSortOptions" :key="opt.mode">
                      <div v-if="i > 0 && opt.group !== pageSortOptions[i-1].group" class="context-menu-separator"></div>
                      <button @click="setSortMode(opt.mode)" class="context-menu-item" :class="{ 'is-selected': sortMode === opt.mode }" role="menuitemradio" :aria-checked="sortMode === opt.mode">
                        <span class="context-menu-icon">{{ sortMode === opt.mode ? '✓' : '' }}</span>
                        <span>{{ opt.label }}</span>
                      </button>
                    </template>
                  </div>
                </div>
                <div class="context-menu-container">
                  <button @click="togglePageMenu" class="btn btn-outline context-menu-btn" title="Daily note options" :aria-expanded="showPageMenu" aria-haspopup="menu">
                    ⋮
                  </button>
                  <div v-if="showPageMenu" class="context-menu" @click.stop @keydown="handlePageMenuKeydown" role="menu">
                    <button @click="moveUndoneTodos" class="context-menu-item" :disabled="loading" role="menuitem">
                      move undone TODOs here
                    </button>
                    <button @click="addFromTemplate" class="context-menu-item" role="menuitem">
                      <span class="context-menu-icon">+</span>
                      <span>add from template…</span>
                    </button>
                    <button @click="enterSelectionMode" class="context-menu-item" role="menuitem">
                      <span class="context-menu-icon">◉</span>
                      <span>select multiple</span>
                    </button>
                    <button @click="toggleFavorited" class="context-menu-item" role="menuitem">
                      <span class="context-menu-icon">★</span>
                      <span>{{ isFavorited ? 'unfavorite' : 'favorite' }}</span>
                    </button>
                    <button @click="enterMonitorMode" class="context-menu-item" role="menuitem">
                      <span class="context-menu-icon">⛶</span>
                      <span>monitor mode</span>
                    </button>
                    <button @click="deletePage" class="context-menu-item context-menu-danger" role="menuitem">
                       <span class="context-menu-icon">×</span>
                       <span>delete</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
            
            <!-- Regular Page Title (Editable) -->
            <div v-else class="page-title-container page-header-flex">
              <div class="page-header-flex-left">
                <button
                  type="button"
                  class="page-favorite-toggle"
                  :class="{ 'is-favorited': isFavorited }"
                  @click="toggleFavorited"
                  :title="isFavorited ? 'Remove from favorites' : 'Add to favorites'"
                  :aria-pressed="isFavorited"
                >{{ isFavorited ? '★' : '☆' }}</button>
                <div v-if="!isEditingTitle" class="page-title-display">
                  <h1 class="page-title-text" tabindex="0" role="button" aria-label="Edit page title" @click="startEditingTitle" @keydown.enter.prevent="startEditingTitle" @keydown.space.prevent="startEditingTitle">{{ page.title || 'Untitled Page' }}</h1>
                </div>
                <div v-else class="page-title-edit">
                  <input
                    ref="titleInput"
                    v-model="newTitle"
                    @keyup.enter="updatePageTitle"
                    @keyup.escape="cancelEditingTitle"
                    class="form-control page-title-input"
                    placeholder="enter page title"
                  />
                  <button @click="updatePageTitle" class="btn btn-success save-title-btn" title="Save title">
                    ✓
                  </button>
                  <button @click="cancelEditingTitle" class="btn btn-outline cancel-title-btn" title="Cancel">
                    ✗
                  </button>
                </div>
                <span v-if="isTemplate" class="page-type-badge" title="This page is a template — use it from the sidebar or the page menu to create a new page from it.">template</span>
              </div>
              <div class="page-actions">
                <div class="context-menu-container page-sort-container">
                  <button @click="togglePageSortMenu" class="btn btn-outline context-menu-btn page-sort-btn" :class="{ 'is-active': isSortActive }" :title="'Sort blocks: ' + sortLabel" :aria-expanded="showPageSortMenu" aria-haspopup="menu">
                    <span class="page-sort-btn-icon" aria-hidden="true">⇅</span>
                    <span class="page-sort-btn-label">{{ isSortActive ? sortLabel : 'sort' }}</span>
                  </button>
                  <div v-if="showPageSortMenu" class="context-menu page-sort-menu" @click.stop @keydown="handlePageSortMenuKeydown" role="menu">
                    <template v-for="(opt, i) in pageSortOptions" :key="opt.mode">
                      <div v-if="i > 0 && opt.group !== pageSortOptions[i-1].group" class="context-menu-separator"></div>
                      <button @click="setSortMode(opt.mode)" class="context-menu-item" :class="{ 'is-selected': sortMode === opt.mode }" role="menuitemradio" :aria-checked="sortMode === opt.mode">
                        <span class="context-menu-icon">{{ sortMode === opt.mode ? '✓' : '' }}</span>
                        <span>{{ opt.label }}</span>
                      </button>
                    </template>
                  </div>
                </div>
                <div class="context-menu-container">
                  <button @click="togglePageMenu" class="btn btn-outline context-menu-btn" title="Page options" :aria-expanded="showPageMenu" aria-haspopup="menu">
                    ⋮
                  </button>
                  <div v-if="showPageMenu" class="context-menu" @click.stop @keydown="handlePageMenuKeydown" role="menu">
                    <button @click="startEditingTitle" class="context-menu-item" role="menuitem">
                      edit title
                    </button>
                    <button v-if="isTemplate" @click="useThisTemplate" class="context-menu-item" role="menuitem">
                      <span class="context-menu-icon">+</span>
                      <span>use this template</span>
                    </button>
                    <button @click="enterSelectionMode" class="context-menu-item" role="menuitem">
                      <span class="context-menu-icon">◉</span>
                      <span>select multiple</span>
                    </button>
                    <button @click="toggleFavorited" class="context-menu-item" role="menuitem">
                      <span class="context-menu-icon">★</span>
                      <span>{{ isFavorited ? 'unfavorite' : 'favorite' }}</span>
                    </button>
                    <button @click="openShareModal" class="context-menu-item" role="menuitem">
                      <span class="context-menu-icon">→</span>
                      <span>share<span v-if="isShared" class="context-menu-badge">on</span></span>
                    </button>
                    <button @click="duplicatePage" class="context-menu-item" role="menuitem">
                      <span class="context-menu-icon">⧉</span>
                      <span>duplicate page</span>
                    </button>
                    <button v-if="!isTemplate" @click="saveAsTemplate" class="context-menu-item" role="menuitem">
                      <span class="context-menu-icon">▤</span>
                      <span>save as template</span>
                    </button>
                    <button v-if="!isTemplate" @click="addFromTemplate" class="context-menu-item" role="menuitem">
                      <span class="context-menu-icon">+</span>
                      <span>add from template…</span>
                    </button>
                    <button @click="enterMonitorMode" class="context-menu-item" role="menuitem">
                      <span class="context-menu-icon">⛶</span>
                      <span>monitor mode</span>
                    </button>
                    <button @click="deletePage" class="context-menu-item context-menu-danger" role="menuitem">
                      <span v-if="isTemplate">delete template</span>
                      <span v-else>delete page</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Selection Mode Toolbar -->
        <div v-if="showSelectionToolbar" class="selection-toolbar" role="toolbar" aria-label="Selection actions">
          <div class="selection-toolbar-status">
            <span class="selection-toolbar-count">{{ selectedBlockCount }}</span>
            <span class="selection-toolbar-label">selected</span>
          </div>
          <div class="selection-toolbar-actions">
            <button
              type="button"
              class="btn btn-outline selection-toolbar-action"
              :disabled="selectedBlockCount === 0"
              @click="bulkMoveSelectedToToday"
              title="Move selected blocks to today's daily note"
            >move to today</button>
            <button
              type="button"
              class="btn btn-outline selection-toolbar-action"
              :disabled="selectedBlockCount === 0"
              @click="bulkMoveSelectedToPage"
              title="Move selected blocks to any page…"
            >move to page…</button>
            <button
              type="button"
              class="btn btn-outline selection-toolbar-action"
              :disabled="selectedBlockCount === 0"
              @click="bulkMoveSelectedUnder"
              title="Nest selected blocks under any block…"
            >move under…</button>
            <button
              type="button"
              class="btn btn-outline selection-toolbar-action"
              :disabled="selectedBlockCount === 0"
              @click="bulkScheduleSelected"
              title="Schedule selected blocks (set a due date / reminder)"
            >schedule…</button>
            <button
              type="button"
              class="btn btn-outline selection-toolbar-action selection-toolbar-danger"
              :disabled="selectedBlockCount === 0"
              @click="bulkDeleteSelected"
              title="Delete selected blocks"
            >delete</button>
            <button
              type="button"
              class="btn btn-outline selection-toolbar-done"
              @click="exitSelectionMode"
              title="Exit selection mode (Esc)"
            >done</button>
          </div>
        </div>

        <!-- Embedded Views Section (pinned above bullets) -->
        <div v-if="embeddedViews.length" class="embedded-views-section">
          <QueryEmbedBlock
            v-for="(embed, idx) in embeddedViews"
            :key="embed.uuid"
            :embed="embed"
            :context-date="currentDate"
            :on-delete="deleteEmbed"
            :on-toggle-collapsed="toggleEmbedCollapsed"
            :on-set-color="setEmbedColor"
            :on-move-up="idx > 0 ? moveEmbedUp : null"
            :on-move-down="idx < embeddedViews.length - 1 ? moveEmbedDown : null"
            :on-schedule-block="scheduleBlock"
            :on-open-block-info="openBlockInfoModal"
            :on-move-block-to-today="moveBlockToToday"
            :on-move-block-to-page="openMovePagePicker"
          />
        </div>

        <!-- Direct Blocks Section -->
        <div class="direct-blocks-section">
          <div
            class="blocks-container"
            @dragover="handleUrlDragOver"
            @drop="handleUrlDrop"
          >
            <template v-for="block in displayBlocks" :key="block.uuid">
              <BlockComponent
                :block="block"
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
                :moveDraggable="true"
                :moveDropTarget="blockDropTarget"
                :moveDrag="blockDrag"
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
                :onBlockSelectClick="handleBlockSelectClick"
                :selectedBlockCount="selectedBlockCount"
                :bulkDeleteSelected="bulkDeleteSelected"
                :bulkMoveSelectedToToday="bulkMoveSelectedToToday"
                :bulkMoveSelectedUnder="bulkMoveSelectedUnder"
                :selectionMode="selectionMode"
              />
            </template>
            <button @click="addNewBlock" class="add-block-btn">
              + add new block
            </button>
          </div>
        </div>

        <!-- Linked References Section -->
        <div v-if="hasReferencedBlocks" class="linked-references-section">
          <h3 class="linked-references-title">
            {{ totalReferencedBlocks }} linked reference{{ totalReferencedBlocks !== 1 ? 's' : '' }}
          </h3>
          
          <div class="referenced-blocks-container">
            <div v-for="block in referencedBlocks" :key="block.uuid" class="referenced-block-wrapper" :class="{ 'in-context': isBlockInContext(block.uuid) }" :data-block-uuid="block.uuid">
              <div class="block-meta">
                <a class="page-title clickable" :href="'/knowledge/page/' + encodeURIComponent(block.page_slug) + '/'">{{ block.page_type === 'daily' ? formatDate(block.page_title) : block.page_title }}</a>
                <span v-if="block.page_date" class="page-date">{{ formatDate(block.page_date) }}</span>
              </div>
              <BlockComponent
                :block="block"
                :reference-mode="true"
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
                :openBlockInfoModal="openBlockInfoModal"
                :openBlockHistoryModal="openBlockHistoryModal"
                :onBlockPaste="onBlockPaste"
                :onBlockDrop="onBlockDrop"
                :onBlockAttachPick="onBlockAttachPick"
                :scheduleBlock="scheduleBlock"
                :copyBlockLink="copyBlockLink"
                :openBlockChatPopover="openBlockChatPopover"
              />
            </div>
          </div>
        </div>

      </div>

      <!-- Monitor mode badge: the one interactive element on a wall
           display. Click exits back to the normal editable page. -->
      <button
        v-if="monitorMode"
        type="button"
        class="monitor-badge"
        @click="exitMonitorMode"
        title="monitor mode: read-only, auto-refreshing. click to exit."
      >◉ live</button>

      <!-- Schedule popover (issue #59 phase 4) -->
      <ScheduleBlockPopover
        :is-open="schedulePopoverOpen"
        :initial-date="schedulePopoverInitialDate"
        :initial-due-time="schedulePopoverInitialDueTime"
        :initial-reminders="schedulePopoverInitialReminders"
        @save="onSchedulePopoverSave"
        @cancel="onSchedulePopoverCancel"
      />

      <!-- AI chat popover for the focused block (issue #91) -->
      <BlockChatPopover
        :is-open="blockChatPopoverOpen"
        :block="blockChatPopoverBlock"
        @close="closeBlockChatPopover"
      />

      <!-- Read-only block-info modal -->
      <BlockInfoModal
        :is-open="blockInfoModalOpen"
        :block="blockInfoModalBlock"
        @close="closeBlockInfoModal"
        @save-completed-at="onSaveBlockCompletedAt"
      />

      <!-- Block revision history modal (issue #234) -->
      <HistoryModal
        :is-open="historyModalOpen"
        :block="historyModalBlock"
        @close="closeBlockHistoryModal"
        @restored="onBlockHistoryRestored"
      />

      <!-- Share modal (issue #90) -->
      <div
        v-if="shareModalOpen"
        class="share-modal-backdrop"
        @click.self="closeShareModal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-modal-title"
      >
        <div class="share-modal">
          <div class="share-modal-header">
            <h2 id="share-modal-title" class="share-modal-title">share "{{ page?.title || 'page' }}"</h2>
            <button @click="closeShareModal" class="share-modal-close" title="Close" aria-label="Close share dialog">×</button>
          </div>
          <div class="share-modal-body">
            <p class="share-modal-help">
              choose who can view this page. anyone with the link will see a read-only version of your blocks.
            </p>
            <div class="share-mode-options" role="radiogroup" aria-label="Share mode">
              <label class="share-mode-option" :class="{ 'is-active': shareMode === 'private' }">
                <input
                  type="radio"
                  name="share-mode"
                  value="private"
                  :checked="shareMode === 'private'"
                  :disabled="shareSavingMode !== null"
                  @change="setShareMode('private')"
                />
                <span class="share-mode-option-body">
                  <span class="share-mode-option-title">private</span>
                  <span class="share-mode-option-desc">only you can view this page</span>
                </span>
              </label>
              <label class="share-mode-option" :class="{ 'is-active': shareMode === 'link' }">
                <input
                  type="radio"
                  name="share-mode"
                  value="link"
                  :checked="shareMode === 'link'"
                  :disabled="shareSavingMode !== null"
                  @change="setShareMode('link')"
                />
                <span class="share-mode-option-body">
                  <span class="share-mode-option-title">anyone with the link</span>
                  <span class="share-mode-option-desc">anyone holding the link can view; not indexed</span>
                </span>
              </label>
            </div>

            <div v-if="isShared" class="share-link-row">
              <input
                ref="shareLinkInput"
                type="text"
                readonly
                :value="shareUrl"
                class="share-link-input"
                @focus="$event.target.select()"
                aria-label="Public share link"
              />
              <button @click="copyShareLink" class="btn btn-outline share-link-copy" :disabled="!shareUrl">
                {{ shareLinkCopied ? 'copied' : 'copy' }}
              </button>
            </div>
            <p v-else class="share-link-hint">switch to a sharing option to generate a link.</p>
          </div>
          <div class="share-modal-footer">
            <button @click="closeShareModal" class="btn btn-outline">done</button>
          </div>
        </div>
      </div>
    </div>
  `,
};

// Register component globally
window.Page = Page;
