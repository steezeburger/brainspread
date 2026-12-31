from datetime import date
from typing import Any, Dict, Iterable, Optional

from django.db import IntegrityError, transaction
from django.db.models import Count, F, Max, Q, QuerySet
from django.utils.text import slugify

from common.repositories.base_repository import BaseRepository

from ..models import Page
from .block_repository import BlockRepository


class PageRepository(BaseRepository):
    model = Page

    @classmethod
    def get_by_uuid(cls, uuid: str, user=None) -> Optional[Page]:
        """Get page by UUID, optionally filtered by user"""
        queryset = cls.get_queryset()
        if user:
            queryset = queryset.filter(user=user)

        try:
            return queryset.get(uuid=uuid)
        except cls.model.DoesNotExist:
            return None

    @classmethod
    def get_pages_for_order_repair(cls, page_date: Optional[str] = None) -> QuerySet:
        """Pages in scope for the block-order repair sweep, optionally
        narrowed to one daily date. Maintenance surface — deliberately
        unscoped by user, mirroring NormalizeBlockOrderForm."""
        queryset = cls.get_queryset()
        if page_date:
            queryset = queryset.filter(date=page_date)
        return queryset

    @classmethod
    def get_by_slug(cls, slug: str, user=None) -> Optional[Page]:
        """Get page by slug, optionally filtered by user"""
        queryset = cls.get_queryset()
        if user:
            queryset = queryset.filter(user=user)

        try:
            return queryset.get(slug=slug)
        except cls.model.DoesNotExist:
            return None

    @classmethod
    def get_user_pages(
        cls,
        user,
        published_only: bool = True,
        limit: int = 10,
        offset: int = 0,
        page_type: Optional[str] = None,
        order_by: str = "modified",
    ) -> Dict[str, Any]:
        """Get paginated user pages with filtering and ordering.

        ``order_by`` vocabulary:
        - "modified" — most-recently-modified first (title tiebreak);
          surfaces the user's working set. The default.
        - "title" — alphabetical.
        - "date" — newest daily date first; undated pages sort last so
          the option stays usable on mixed-type lists.
        """
        queryset = cls.get_queryset().filter(user=user)

        if published_only:
            queryset = queryset.filter(is_published=True)
        if page_type:
            queryset = queryset.filter(page_type=page_type)

        if order_by == "title":
            queryset = queryset.order_by("title")
        elif order_by == "date":
            queryset = queryset.order_by(
                F("date").desc(nulls_last=True), "-modified_at"
            )
        else:
            queryset = queryset.order_by("-modified_at", "title")

        total_count = queryset.count()
        pages = list(queryset[offset : offset + limit])

        return {
            "pages": pages,
            "total_count": total_count,
            "has_more": (offset + limit) < total_count,
        }

    @classmethod
    def get_daily_note(cls, user, date: date) -> Optional[Page]:
        """Get daily note for specific date"""
        try:
            return cls.get_queryset().get(user=user, page_type="daily", date=date)
        except cls.model.DoesNotExist:
            return None

    @classmethod
    def get_or_create_daily_note(cls, user, date: date) -> tuple[Page, bool]:
        """Get or create daily note for specific date"""
        date_str = date.strftime("%Y-%m-%d")
        return cls._get_or_create_with_revive(
            user, date_str, {"title": date_str, "page_type": "daily", "date": date}
        )

    @classmethod
    def get_by_title(cls, user, title: str) -> Optional[Page]:
        """Get a page by case-insensitive exact-match title."""
        return cls.get_queryset().filter(user=user, title__iexact=title).first()

    @classmethod
    def get_by_title_or_slug(cls, user, query: str) -> Optional[Page]:
        """Match by case-insensitive title or slug, title first.

        Two cheap indexed lookups instead of one OR — keeps the
        priority explicit (title beats slug on tie) without an annotated
        CASE expression. The assistant often gets a slug form (e.g.
        from `#food-log` in user input) while pages have human titles
        like 'Food Log'; falling back to slug avoids a 'page not
        found' for what's clearly the same thing.
        """
        return cls.get_by_title(user, query) or (
            cls.get_queryset().filter(user=user, slug__iexact=query).first()
        )

    @classmethod
    def get_or_create_by_title(cls, user, title: str) -> Page:
        """Get or create a page by title, slugified the same way
        CreatePageCommand does. Used where a reference should behave as
        if the user had typed "New Page" with this exact title the
        moment nothing matched — e.g. an automation's `on <page>`
        target, which auto-creates the same way typing a #hashtag
        auto-creates its tag page."""
        page, _ = cls._get_or_create_with_revive(
            user, slugify(title)[:200] or "page", {"title": title, "is_published": True}
        )
        return page

    @classmethod
    def get_or_create_by_slug(cls, user, slug: str) -> Page:
        """Get or create a page by slug, humanizing the title the same
        way typing a #hashtag into content does (see
        SyncBlockTagsCommand). Used where a bare tag slug should
        auto-vivify — e.g. an automation's `tagged <slug>` clause."""
        page, _ = cls._get_or_create_with_revive(
            user, slug, {"title": slug.replace("-", " ").title(), "is_published": True}
        )
        return page

    @classmethod
    def _get_or_create_with_revive(
        cls, user, slug: str, create_defaults: dict
    ) -> tuple[Page, bool]:
        """Shared body for the get_or_create_by_* methods above.

        `(user, slug)` is unique regardless of `is_active`, so a
        soft-deleted page still occupies its slug — filtering to active
        pages and then creating on a miss would raise an IntegrityError
        the moment that slug belongs to a trashed page. Reviving that
        page (undeleting it and restoring the blocks that were
        cascade-deleted with it, mirroring RestorePageCommand) is the
        only valid outcome once a slug is taken; only a genuinely new
        slug creates a fresh row. The `.create()` is still guarded by a
        race-condition fallback since the "does it exist" check and the
        insert aren't atomic together.
        """
        existing = cls._get_active_or_revive_by_slug(user, slug)
        if existing:
            return existing, False

        try:
            page = cls.model.objects.create(user=user, slug=slug, **create_defaults)
        except IntegrityError:
            page = cls._get_active_or_revive_by_slug(user, slug)
            if page is None:
                raise
        return page, True

    @classmethod
    def _get_active_or_revive_by_slug(cls, user, slug: str) -> Optional[Page]:
        """The live page at this slug, reviving it first if it exists
        only as a soft-deleted row (see _get_or_create_with_revive)."""
        page = cls.get_queryset().filter(user=user, slug=slug).first()
        if page:
            return page

        deleted_page = cls.get_deleted_by_slug(slug, user)
        if not deleted_page:
            return None

        with transaction.atomic():
            deleted_page.undelete()
            BlockRepository.restore_page_blocks(deleted_page)
        return deleted_page

    @classmethod
    def get_deleted_by_slug(cls, slug: str, user) -> Optional[Page]:
        """Get a soft-deleted page by slug, scoped to `user` — the
        read side _get_active_or_revive_by_slug uses to find the page
        occupying a slug that's no longer active."""
        try:
            return cls.model.objects.deleted().get(slug=slug, user=user)
        except cls.model.DoesNotExist:
            return None

    @classmethod
    def get_by_slugs(cls, user, slugs: Iterable[str]) -> QuerySet:
        """Live pages for `user` matching any of `slugs` — resolves
        hashtag slugs parsed from block content back to their tag
        pages (see SyncBlockTagsCommand)."""
        return cls.get_queryset().filter(user=user, slug__in=list(slugs))

    @classmethod
    def search_by_title(cls, user, query: str) -> QuerySet:
        """Search pages by title"""
        return cls.get_queryset().filter(user=user, title__icontains=query)

    @classmethod
    def search(
        cls,
        user,
        query: str,
        page_type: Optional[str] = None,
    ) -> QuerySet:
        """Search published pages by title or slug, for the hashtag
        autocomplete and page-search endpoints.

        A single-character query matches by prefix only — a bare "c"
        matching "roam research" would be more noise than signal.
        Multi-character queries fall back to substring search so typing
        in the middle of a title still surfaces relevant pages. Ordered
        by most-recently-modified first, then title.
        """
        if len(query) == 1:
            search_q = Q(title__istartswith=query) | Q(slug__istartswith=query)
        else:
            search_q = Q(title__icontains=query) | Q(slug__icontains=query)

        queryset = (
            cls.get_queryset()
            .filter(user=user, is_published=True)
            .filter(search_q)
            .order_by("-modified_at", "title")
            .select_related("user")
        )
        if page_type:
            queryset = queryset.filter(page_type=page_type)

        return queryset

    @classmethod
    def get_dailies_in_range(cls, user, start_date: date, end_date: date) -> QuerySet:
        """Daily-note pages with a date in the inclusive [start, end] range."""
        return (
            cls.get_queryset()
            .filter(
                user=user,
                page_type="daily",
                date__gte=start_date,
                date__lte=end_date,
            )
            .order_by("date")
        )

    @classmethod
    def get_published_pages(cls, user) -> QuerySet:
        """Get all published pages for user"""
        return cls.get_queryset().filter(user=user, is_published=True)

    @classmethod
    def get_unpublished_pages(cls, user) -> QuerySet:
        """Get all unpublished pages for user"""
        return cls.get_queryset().filter(user=user, is_published=False)

    @classmethod
    def create(cls, data: dict) -> Page:
        """Create a new page"""
        return cls.model.objects.create(**data)

    @classmethod
    def update(cls, *, pk=None, uuid=None, obj: Page = None, data: dict) -> Page:
        """Update a page"""
        if obj:
            page = obj
        elif uuid:
            page = cls.get_by_uuid(uuid)
        else:
            page = cls.get(pk=pk)

        if not page:
            raise cls.model.DoesNotExist("Page not found")

        for field, value in data.items():
            if hasattr(page, field):
                setattr(page, field, value)

        page.save()
        return page

    @classmethod
    def delete_by_uuid(cls, uuid: str, user=None) -> bool:
        """Delete page by UUID"""
        page = cls.get_by_uuid(uuid, user)
        if page:
            page.delete()
            return True
        return False

    @classmethod
    def get_pages_by_date_range(cls, user, start_date, end_date, limit=50) -> QuerySet:
        """Get pages modified within the specified date range"""
        return (
            cls.get_queryset()
            .filter(user=user, modified_at__gte=start_date, modified_at__lte=end_date)
            .order_by("-date", "-modified_at")[:limit]
        )

    @classmethod
    def get_recently_modified(cls, user, limit: int) -> QuerySet:
        """Most-recently-modified pages, no content filter — used by
        the assistant's get_recent_activity tool. Distinct from
        get_recent_pages, which excludes empty pages and is geared at
        the dashboard's 'recent activity' feed."""
        return cls.get_queryset().filter(user=user).order_by("-modified_at")[:limit]

    @classmethod
    def get_recent_pages(cls, user, limit=7, since=None) -> QuerySet:
        """Get the most recently modified pages that have meaningful content.

        Includes pages that have blocks as well as whiteboard pages (whose
        content lives in Page.whiteboard_snapshot as a tldraw snapshot
        rather than in Block rows). ``since`` drops pages last modified
        before that datetime.
        """
        qs = cls.get_queryset().filter(user=user)
        if since is not None:
            qs = qs.filter(modified_at__gte=since)
        return (
            qs.select_related("user")
            .annotate(block_count=Count("blocks", filter=Q(blocks__is_active=True)))
            .filter(Q(block_count__gt=0) | Q(page_type="whiteboard"))
            .order_by("-modified_at")[:limit]
        )

    @classmethod
    def get_favorited(cls, user) -> QuerySet:
        """Get the user's starred pages, ordered by their drag-sorted
        position. Ties (e.g. an existing user whose favorites all share the
        default 0 position) fall back to title for a stable order."""
        return (
            cls.get_queryset()
            .filter(user=user, favorited=True)
            .order_by("favorite_position", "title")
        )

    @classmethod
    def next_favorite_position(cls, user) -> int:
        """Return the next-highest favorite_position for newly favorited
        pages so they land at the bottom of the Favorites list."""
        result = (
            cls.get_queryset()
            .filter(user=user, favorited=True)
            .aggregate(max_pos=Max("favorite_position"))
        )
        max_pos = result.get("max_pos")
        return (max_pos + 1) if max_pos is not None else 0

    @classmethod
    def get_tag_page(cls, tag_name: str, user) -> Optional[Page]:
        """Get tag page by tag name"""
        try:
            return cls.get_queryset().get(
                title=f"#{tag_name}", page_type="tag", user=user
            )
        except cls.model.DoesNotExist:
            return None

    @classmethod
    def get_all_tag_pages(cls, user) -> QuerySet:
        """Get all tag pages for a user"""
        return cls.get_queryset().filter(user=user, page_type="tag").order_by("title")

    @classmethod
    def slug_exists_for_user(
        cls, slug: str, user, exclude_page_uuid: str = None
    ) -> bool:
        """Check if a slug already exists for a user, optionally excluding a specific page"""
        queryset = cls.get_queryset().filter(user=user, slug=slug)

        if exclude_page_uuid:
            queryset = queryset.exclude(uuid=exclude_page_uuid)

        return queryset.exists()

    @classmethod
    def get_user_templates(cls, user) -> QuerySet:
        """User's template pages, alphabetical. Templates are pages with
        page_type='template' that the user can instantiate into new
        regular pages (issue #106)."""
        return (
            cls.get_queryset().filter(user=user, page_type="template").order_by("title")
        )

    @classmethod
    def get_by_share_token(cls, share_token: str) -> Optional[Page]:
        """Get a page by its public share token, active pages only — an
        archived page's share link stops resolving immediately, same as
        flipping share_mode back to private."""
        try:
            return cls.get_queryset().get(share_token=share_token)
        except cls.model.DoesNotExist:
            return None

    @classmethod
    def get_deleted_queryset(cls) -> QuerySet:
        """All soft-deleted pages, unscoped by user — a form-field
        queryset counterpart to get_queryset(); callers still enforce
        per-user ownership themselves (see RestorePageForm.clean_page)."""
        return cls.model.objects.deleted()

    @classmethod
    def get_deleted_by_uuid(cls, uuid: str, user) -> Optional[Page]:
        """Get a soft-deleted page by UUID, scoped to `user` — the read
        side of the restore flow. Bypasses the active-only default
        queryset on purpose."""
        try:
            return cls.model.objects.deleted().get(uuid=uuid, user=user)
        except cls.model.DoesNotExist:
            return None

    @classmethod
    def get_deleted_pages(cls, user, limit: int = 50) -> QuerySet:
        """Trash view: the user's soft-deleted pages, most-recently-deleted
        first."""
        return (
            cls.model.objects.deleted()
            .filter(user=user)
            .order_by("-deleted_at")[:limit]
        )

    @classmethod
    def get_purgeable(cls, cutoff) -> QuerySet:
        """Soft-deleted pages past the retention cutoff — the purge job's
        read side. Unscoped by user; it's a maintenance sweep across
        everyone, mirroring get_pages_for_order_repair."""
        return cls.model.objects.deleted().filter(deleted_at__lt=cutoff)

    @classmethod
    def get_template_by_title(cls, user, title: str) -> Optional[Page]:
        """The user's template page matching this reference — title first,
        slug fallback, both case-insensitive (mirrors get_by_title_or_slug,
        scoped to templates). Used by the automations `apply_template`
        action, so `"daily log"` and `"daily-log"` both resolve."""
        ref = title.strip()
        templates = cls.get_queryset().filter(user=user, page_type="template")
        return (
            templates.filter(title__iexact=ref).first()
            or templates.filter(slug__iexact=ref).first()
        )
