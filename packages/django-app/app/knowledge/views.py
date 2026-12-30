import re
from typing import Dict, List, Optional, TypedDict
from urllib.parse import urlparse

from django.conf import settings
from django.contrib.staticfiles import finders
from django.core.exceptions import ValidationError
from django.http import Http404, HttpResponse
from django.shortcuts import render
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from assets.models import Asset
from knowledge.commands import (
    AddTemplateBlocksToPageCommand,
    BlockUpdateConflictError,
    BulkDeleteBlocksCommand,
    BulkMoveBlocksCommand,
    BulkMoveBlocksToPageCommand,
    BulkScheduleCommand,
    ConsumeReminderActionCommand,
    CreateBlockCommand,
    CreateCustomVariableCommand,
    CreatePageCommand,
    CreatePageEmbeddedViewCommand,
    CreateSavedViewCommand,
    DeleteBlockCommand,
    DeleteCustomVariableCommand,
    DeletePageCommand,
    DeletePageEmbeddedViewCommand,
    DeleteSavedViewCommand,
    DuplicateBlockCommand,
    DuplicatePageCommand,
    DuplicateSavedViewCommand,
    GetFavoritedPagesCommand,
    GetGraphDataCommand,
    GetHistoricalDataCommand,
    GetPageWithBlocksCommand,
    GetSavedViewCommand,
    GetTagContentCommand,
    GetUserPagesCommand,
    ListBlockRevisionsCommand,
    ListCustomVariablesCommand,
    ListSavedViewsCommand,
    ListTemplatesCommand,
    ListTrashCommand,
    MoveBlockToDailyCommand,
    MoveBlockToPageCommand,
    MoveUndoneTodosCommand,
    PreviewSavedViewCommand,
    ReorderBlocksCommand,
    ReorderFavoritedPagesCommand,
    ReorderPageEmbeddedViewsCommand,
    RestoreBlockCommand,
    RestoreBlockRevisionCommand,
    RestorePageCommand,
    RunAutomationCommand,
    RunSavedViewCommand,
    ScheduleBlockCommand,
    SearchNotesCommand,
    SearchPagesCommand,
    SetBlockCompletedAtCommand,
    SetPageFavoritedCommand,
    SetSavedViewArchivedCommand,
    SetSavedViewPinnedCommand,
    SharePageCommand,
    ShiftBlockCommand,
    ToggleBlockTodoCommand,
    UpdateBlockCommand,
    UpdateCustomVariableCommand,
    UpdatePageCommand,
    UpdatePageEmbeddedViewCommand,
    UpdateSavedViewCommand,
)
from knowledge.commands.add_template_blocks_to_page_command import (
    AddTemplateBlocksToPageData,
)
from knowledge.commands.bulk_delete_blocks_command import BulkDeleteBlocksData
from knowledge.commands.bulk_move_blocks_command import BulkMoveBlocksData
from knowledge.commands.bulk_move_blocks_to_page_command import (
    BulkMoveBlocksToPageData,
)
from knowledge.commands.get_graph_data_command import GraphData
from knowledge.commands.get_historical_data_command import HistoricalData
from knowledge.commands.get_tag_content_command import TagContentData
from knowledge.commands.list_trash_command import TrashData
from knowledge.commands.move_block_to_daily_command import MoveBlockToDailyData
from knowledge.commands.move_block_to_page_command import MoveBlockToPageData
from knowledge.commands.move_undone_todos_command import MoveUndoneTodosData
from knowledge.forms import (
    AddTemplateBlocksToPageForm,
    BulkDeleteBlocksForm,
    BulkMoveBlocksForm,
    BulkMoveBlocksToPageForm,
    BulkScheduleForm,
    ConsumeReminderActionForm,
    CreateBlockForm,
    CreateCustomVariableForm,
    CreatePageEmbeddedViewForm,
    CreatePageForm,
    CreateSavedViewForm,
    DeleteBlockForm,
    DeleteCustomVariableForm,
    DeletePageEmbeddedViewForm,
    DeletePageForm,
    DeleteSavedViewForm,
    DuplicateBlockForm,
    DuplicatePageForm,
    DuplicateSavedViewForm,
    GetFavoritedPagesForm,
    GetGraphDataForm,
    GetHistoricalDataForm,
    GetPageWithBlocksForm,
    GetSavedViewForm,
    GetTagContentForm,
    GetUserPagesForm,
    ListBlockRevisionsForm,
    ListCustomVariablesForm,
    ListSavedViewsForm,
    ListTemplatesForm,
    ListTrashForm,
    MoveBlockToDailyForm,
    MoveBlockToPageForm,
    MoveUndoneTodosForm,
    PreviewSavedViewForm,
    ReorderBlocksForm,
    ReorderFavoritedPagesForm,
    ReorderPageEmbeddedViewsForm,
    RestoreBlockForm,
    RestoreBlockRevisionForm,
    RestorePageForm,
    RunAutomationForm,
    RunSavedViewForm,
    ScheduleBlockForm,
    SearchNotesForm,
    SearchPagesForm,
    SetBlockCompletedAtForm,
    SetPageFavoritedForm,
    SetSavedViewArchivedForm,
    SetSavedViewPinnedForm,
    SharePageForm,
    ShiftBlockForm,
    ToggleBlockTodoForm,
    UpdateBlockForm,
    UpdateCustomVariableForm,
    UpdatePageEmbeddedViewForm,
    UpdatePageForm,
    UpdateSavedViewForm,
)
from knowledge.models import BlockData, BlockRevisionData, PageData, PagesData
from knowledge.models.page import PageWithBlocksData
from knowledge.repositories import BlockRepository, PageRepository, SavedViewRepository


# API Response Types with specific data types
class PageResponse(TypedDict):
    success: bool
    data: Optional[PageData]
    errors: Optional[Dict[str, List[str]]]


class PagesResponse(TypedDict):
    success: bool
    data: Optional[PagesData]
    errors: Optional[Dict[str, List[str]]]


class BlockResponse(TypedDict):
    success: bool
    data: Optional[BlockData]
    errors: Optional[Dict[str, List[str]]]


class DeleteResponse(TypedDict):
    success: bool
    data: Optional[Dict[str, str]]
    errors: Optional[Dict[str, List[str]]]


class TrashResponse(TypedDict):
    success: bool
    data: Optional[TrashData]
    errors: Optional[Dict[str, List[str]]]


class GetHistoricalDataResponse(TypedDict):
    success: bool
    data: Optional[HistoricalData]
    errors: Optional[Dict[str, List[str]]]


class GetTagContentResponse(TypedDict):
    success: bool
    data: Optional[TagContentData]
    errors: Optional[Dict[str, List[str]]]


class GetPageWithBlocksResponse(TypedDict):
    success: bool
    data: Optional[PageWithBlocksData]
    errors: Optional[Dict[str, List[str]]]


class MoveUndoneTodosResponse(TypedDict):
    success: bool
    data: Optional[MoveUndoneTodosData]
    errors: Optional[Dict[str, List[str]]]


class MoveBlockToDailyResponse(TypedDict):
    success: bool
    data: Optional[MoveBlockToDailyData]
    errors: Optional[Dict[str, List[str]]]


class MoveBlockToPageResponse(TypedDict):
    success: bool
    data: Optional[MoveBlockToPageData]
    errors: Optional[Dict[str, List[str]]]


class AddTemplateBlocksToPageResponse(TypedDict):
    success: bool
    data: Optional[AddTemplateBlocksToPageData]
    errors: Optional[Dict[str, List[str]]]


class GraphDataResponse(TypedDict):
    success: bool
    data: Optional[GraphData]
    errors: Optional[Dict[str, List[str]]]


class BulkDeleteBlocksResponse(TypedDict):
    success: bool
    data: Optional[BulkDeleteBlocksData]
    errors: Optional[Dict[str, List[str]]]


class BulkMoveBlocksResponse(TypedDict):
    success: bool
    data: Optional[BulkMoveBlocksData]
    errors: Optional[Dict[str, List[str]]]


class BulkMoveBlocksToPageResponse(TypedDict):
    success: bool
    data: Optional[BulkMoveBlocksToPageData]
    errors: Optional[Dict[str, List[str]]]


class ListBlockRevisionsResponse(TypedDict):
    success: bool
    data: Optional[List[BlockRevisionData]]
    errors: Optional[Dict[str, List[str]]]


@ensure_csrf_cookie
def index(request, date=None, tag_name=None, slug=None):
    # The SPA reads the CSRF token from the `csrftoken` cookie (see
    # api.js), so the cookie has to be set on the shell response. This
    # decorator is what does that. It used to be a bare {% csrf_token %}
    # in base.html's <head>, but that tag renders a hidden <input>, and
    # an <input> is not allowed in <head> - the parser closed </head>
    # early and every <link rel="icon"> / rel="manifest" below it landed
    # in <body>, where neither is honored. Keep the cookie here, not in
    # the template head.
    #
    # The HTML shell references hashed/versioned asset URLs, so it must
    # never be cached - otherwise mobile browsers keep serving stale script
    # tags and never pick up new deploys.
    response = render(request, "knowledge/index.html")
    response["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
    response["Pragma"] = "no-cache"
    response["Expires"] = "0"
    return response


def service_worker(request):
    # A service worker's default scope is the directory of the URL it's
    # served from, so this must be served at /knowledge/sw.js (not
    # /static/...) for its scope to cover the whole SPA rather than just
    # /static/. The file itself still lives under static/ like any other
    # JS asset; this view just serves it from the SPA root.
    path = finders.find("knowledge/js/sw.js")
    with open(path, "rb") as f:
        content = f.read()
    response = HttpResponse(content, content_type="application/javascript")
    response["Cache-Control"] = "no-cache, no-store, must-revalidate, max-age=0"
    return response


def _public_asset_url(share_token: str, asset_uuid: str) -> str:
    """Build the public, no-auth asset URL the share template should use."""
    return f"/knowledge/share/{share_token}/asset/{asset_uuid}/"


# Editor-side asset URLs look like "/api/assets/<uuid>/" and require auth.
# The public view rewrites them to a token-scoped sibling that resolves
# only for assets referenced by the currently shared page.
_AUTHED_ASSET_URL = re.compile(r"/api/assets/([0-9a-fA-F-]{32,36})/")


def _rewrite_asset_urls(content: str, share_token: str) -> str:
    """Rewrite editor /api/assets/<uuid>/ URLs to the token-scoped public path.

    Block content can embed image markdown like
    ![](/api/assets/<uuid>/) — those URLs would 401 for anonymous viewers.
    The public path checks both that the share is active AND that the
    asset is referenced by the page, so this rewrite doesn't widen access.
    """
    if not content:
        return content
    return _AUTHED_ASSET_URL.sub(
        lambda m: _public_asset_url(share_token, m.group(1)), content
    )


# Trailing run of `#tag` tokens on an embed block's content — mirrors the
# editor-side BlockComponent.parseEmbedContent regex so the public view peels
# tags off the title the same way the owner sees them.
_EMBED_TRAILING_TAGS_RE = re.compile(
    r"(?:^|\s)#[A-Za-z0-9_-]+(?:\s+#[A-Za-z0-9_-]+)*\s*$"
)
_EMBED_TAG_RE = re.compile(r"#([A-Za-z0-9_-]+)")


def _parse_embed_content(content: str) -> "tuple[str, List[str]]":
    """Split an embed block's content into (title, tags).

    Embed blocks store their label and a trailing run of `#tag` tokens in a
    single content field; the editor splits them for display and so must the
    public view. Mirrors BlockComponent.parseEmbedContent.
    """
    if not content:
        return "", []
    match = _EMBED_TRAILING_TAGS_RE.search(content)
    if not match:
        return content.strip(), []
    tag_part = match.group(0)
    title = content[: len(content) - len(tag_part)].strip()
    tags: List[str] = []
    seen = set()
    for slug in _EMBED_TAG_RE.findall(tag_part):
        if slug not in seen:
            seen.add(slug)
            tags.append(slug)
    return title, tags


def _embed_display_title(content: str, media_url: str) -> "tuple[str, List[str]]":
    """Return the (title, tags) to show for an embed block, falling back to
    the URL's hostname when there's no explicit label — same behavior as the
    editor's embedTitle computed.
    """
    title, tags = _parse_embed_content(content)
    if not title or title == media_url:
        hostname = ""
        try:
            hostname = urlparse(media_url).hostname or ""
        except ValueError:
            hostname = ""
        if hostname.startswith("www."):
            hostname = hostname[len("www.") :]
        title = hostname or media_url
    return title, tags


def _serialize_block_tree(block, share_token: str) -> dict:
    """Render a block + its descendants as a plain dict tree for the public
    template. Strips fields the public template doesn't need so we don't
    accidentally leak owner-only metadata (reminders, asset internals, etc.).
    """
    asset_uuid = str(block.asset.uuid) if block.asset_id else None
    asset_file_type = block.asset.file_type if block.asset_id else None
    is_embed = block.content_type == "embed" and bool(block.media_url)
    embed_title, embed_tags = (
        _embed_display_title(block.content, block.media_url) if is_embed else ("", [])
    )
    return {
        "uuid": str(block.uuid),
        "content": _rewrite_asset_urls(block.content, share_token),
        "block_type": block.block_type,
        "content_type": block.content_type,
        "media_url": block.media_url,
        "is_embed": is_embed,
        "embed_title": embed_title,
        "embed_tags": embed_tags,
        "asset_url": (
            _public_asset_url(share_token, asset_uuid) if asset_uuid else None
        ),
        "asset_is_image": asset_file_type == "image",
        "children": [
            _serialize_block_tree(child, share_token)
            for child in BlockRepository.get_child_blocks(block)
        ],
    }


def _serialize_referenced_block(block, share_token: str) -> dict:
    """Dict for a block that lives on another page but is tagged with the
    shared page. Carries source-page context so the template can label
    "from <daily date> / <page title>" without exposing a working link to
    the source page.

    Includes the block's nested children (as block-tree dicts) so the
    recipient can see the sub-blocks under a tagged note — matching the
    editor's linked-references section, which now expands children too.
    """
    asset_uuid = str(block.asset.uuid) if block.asset_id else None
    asset_file_type = block.asset.file_type if block.asset_id else None
    source = block.page
    is_embed = block.content_type == "embed" and bool(block.media_url)
    embed_title, embed_tags = (
        _embed_display_title(block.content, block.media_url) if is_embed else ("", [])
    )
    return {
        "uuid": str(block.uuid),
        "content": _rewrite_asset_urls(block.content, share_token),
        "block_type": block.block_type,
        "content_type": block.content_type,
        "media_url": block.media_url,
        "is_embed": is_embed,
        "embed_title": embed_title,
        "embed_tags": embed_tags,
        "asset_url": (
            _public_asset_url(share_token, asset_uuid) if asset_uuid else None
        ),
        "asset_is_image": asset_file_type == "image",
        "source_page_title": source.title if source else "",
        "source_page_type": source.page_type if source else "",
        "source_page_date": (
            source.date.isoformat() if source and source.date else None
        ),
        "children": [
            _serialize_block_tree(child, share_token)
            for child in BlockRepository.get_child_blocks(block)
        ],
    }


def public_page(request, share_token: str):
    """Public, no-auth read-only view of a shared page. Resolves the
    share_token to a Page only if its current share_mode is "link" —
    flipping back to private breaks all outstanding links immediately.
    """
    page = PageRepository.get_by_share_token(share_token)
    if page is None:
        raise Http404("Shared page not found")

    if not page.is_publicly_viewable:
        raise Http404("Shared page not found")

    blocks = [
        _serialize_block_tree(b, share_token)
        for b in BlockRepository.get_root_blocks(page)
    ]
    # Linked references — blocks elsewhere that tag this page (e.g. daily
    # notes that mention #food-log). For a topic / tag-style page these
    # ARE the content, so the share view would be empty without them.
    # Descendants whose ancestor is also tagged are dropped (they already
    # render nested under that ancestor) so the same block isn't shown twice.
    referenced_blocks = BlockRepository.get_referenced_blocks(
        page, order_by=("-page__date", "-modified_at", "order")
    )
    references = [
        _serialize_referenced_block(b, share_token) for b in referenced_blocks
    ]

    response = render(
        request,
        "knowledge/public_page.html",
        {
            "page": page,
            "blocks": blocks,
            "references": references,
            "owner_email": page.user.email,
            # Visitors are anonymous, so the shared page follows the
            # page owner's emoji preference.
            "render_emoji": page.user.render_emoji,
        },
    )
    # Public pages can be cached briefly by the browser, but always revalidate
    # — owners can revoke or edit at any time.
    response["Cache-Control"] = "no-cache, must-revalidate, max-age=0"
    return response


def public_asset(request, share_token: str, asset_uuid: str):
    """Public, no-auth asset bytes for assets referenced by a shared page.

    The asset must satisfy two conditions to resolve:
      1. The share_token belongs to a page whose current share_mode is
         "link" (private = revoked, immediate 404).
      2. Some block on that page references the asset (FK match) — or
         embeds it in content via /api/assets/<uuid>/. This stops a
         malicious viewer from substituting an unrelated asset_uuid into
         the URL to read other content the owner hasn't actually shared.
    """
    page = PageRepository.get_by_share_token(share_token)
    if page is None:
        raise Http404("Shared asset not found")

    if not page.is_publicly_viewable:
        raise Http404("Shared asset not found")

    try:
        asset = Asset.objects.get(uuid=asset_uuid, user=page.user)
    except (Asset.DoesNotExist, ValueError, ValidationError):
        raise Http404("Shared asset not found")

    # An asset is considered "shared" if any block visible on the public
    # page uses it. That includes both blocks living on the page itself
    # (page.blocks) and blocks tagged with the page (page.tagged_blocks)
    # — the public render shows both, so both must be able to load images.
    inline_marker = f"/api/assets/{asset_uuid}/"
    direct_match = (
        page.blocks.filter(asset=asset).exists()
        or page.blocks.filter(content__contains=inline_marker).exists()
    )
    tagged_match = (
        page.tagged_blocks.filter(asset=asset).exists()
        or page.tagged_blocks.filter(content__contains=inline_marker).exists()
    )
    if not (direct_match or tagged_match):
        raise Http404("Shared asset not found")

    if not asset.file:
        raise Http404("Shared asset not found")

    try:
        with asset.file.open("rb") as fh:
            body = fh.read()
    except FileNotFoundError:
        raise Http404("Shared asset not found")

    response = HttpResponse(
        body, content_type=asset.mime_type or "application/octet-stream"
    )
    if asset.original_filename:
        response["Content-Disposition"] = (
            f'inline; filename="{asset.original_filename}"'
        )
    else:
        response["Content-Disposition"] = "inline"
    response["Cache-Control"] = "no-cache, must-revalidate, max-age=0"
    return response


# Page management endpoints
@api_view(["POST"])
@permission_classes([IsAuthenticated])
def create_page(request):
    """API endpoint to create page"""
    try:
        data = request.data
        data["user"] = request.user.id
        form = CreatePageForm(data)

        if form.is_valid():
            command = CreatePageCommand(form)
            page = command.execute()

            response: PageResponse = {
                "success": True,
                "data": page.to_dict(),
                "errors": None,
            }

            return Response(response)
        else:
            response: PageResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except ValidationError as e:
        response: PageResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except Exception as e:
        response: PageResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def get_tag_content(request, tag_name):
    """Get all content (blocks and pages) associated with a specific tag"""
    try:
        # Use command to get tag content
        data = {"user": request.user.id, "tag_name": tag_name}
        form = GetTagContentForm(data)

        if not form.is_valid():
            return Response(
                {"success": False, "errors": form.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )

        command = GetTagContentCommand(form)
        result = command.execute()

        if not result:
            return Response(
                {"success": False, "errors": {"tag": ["Tag not found"]}},
                status=status.HTTP_404_NOT_FOUND,
            )

        # Format the response data
        direct_blocks_data = []
        for block in result["direct_blocks"]:
            direct_blocks_data.append(BlockRepository.get_tree_dict(block))

        referenced_blocks_data = []
        for block in result["referenced_blocks"]:
            referenced_blocks_data.append(
                BlockRepository.get_tree_dict(block, include_page_context=True)
            )

        pages_data = []
        for page in result["pages"]:
            pages_data.append(page.to_dict())

        tag_content_data: TagContentData = {
            "tag_page": result["tag_page"].to_dict(),
            "direct_blocks": direct_blocks_data,
            "referenced_blocks": referenced_blocks_data,
            "pages": pages_data,
            "total_blocks": len(direct_blocks_data) + len(referenced_blocks_data),
            "total_pages": len(pages_data),
            "total_content": len(direct_blocks_data)
            + len(referenced_blocks_data)
            + len(pages_data),
        }

        response: GetTagContentResponse = {
            "success": True,
            "data": tag_content_data,
            "errors": None,
        }

        return Response(response)

    except Exception as e:
        response: GetTagContentResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["PUT"])
@permission_classes([IsAuthenticated])
def update_page(request):
    """API endpoint to update page"""
    try:
        data = request.data
        data["user"] = request.user.id
        form = UpdatePageForm(data)

        if form.is_valid():
            command = UpdatePageCommand(form)
            page = command.execute()

            response: PageResponse = {
                "success": True,
                "data": page.to_dict(),
                "errors": None,
            }

            return Response(response)
        else:
            response: PageResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except ValidationError as e:
        return Response(
            {"success": False, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        response: PageResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def share_page(request):
    """Set the public share mode for a page. Returns the page with its
    share_token populated so the client can render a copy-link UI.
    """
    try:
        data = request.data.copy()
        data["user"] = request.user.id
        form = SharePageForm(data)

        if form.is_valid():
            command = SharePageCommand(form)
            page = command.execute()

            response: PageResponse = {
                "success": True,
                "data": page.to_dict(),
                "errors": None,
            }
            return Response(response)

        response: PageResponse = {
            "success": False,
            "data": None,
            "errors": form.errors,
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except ValidationError as e:
        return Response(
            {"success": False, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        response: PageResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def set_page_favorited(request):
    """Star or unstar a page for the Favorites section in the left nav."""
    try:
        data = request.data.copy()
        data["user"] = request.user.id
        form = SetPageFavoritedForm(data)

        if form.is_valid():
            command = SetPageFavoritedCommand(form)
            page = command.execute()

            response: PageResponse = {
                "success": True,
                "data": page.to_dict(),
                "errors": None,
            }
            return Response(response)

        response: PageResponse = {
            "success": False,
            "data": None,
            "errors": form.errors,
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except ValidationError as e:
        return Response(
            {"success": False, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        response: PageResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def get_favorited_pages(request):
    """Return the user's starred pages for the Favorites left-nav section."""
    try:
        form = GetFavoritedPagesForm({"user": request.user.id})

        if form.is_valid():
            command = GetFavoritedPagesCommand(form)
            pages = command.execute()

            pages_data: PagesData = {
                "pages": [page.to_dict() for page in pages],
                "total_count": len(pages),
                "has_more": False,
            }

            response: PagesResponse = {
                "success": True,
                "data": pages_data,
                "errors": None,
            }
            return Response(response)

        response: PagesResponse = {
            "success": False,
            "data": None,
            "errors": form.errors,
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except Exception as e:
        response: PagesResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def reorder_favorited_pages(request):
    """Persist a new drag-sorted order for the user's Favorites list."""
    try:
        data = request.data.copy()
        data["user"] = request.user.id
        form = ReorderFavoritedPagesForm(data)

        if form.is_valid():
            command = ReorderFavoritedPagesCommand(form)
            pages = command.execute()

            pages_data: PagesData = {
                "pages": [page.to_dict() for page in pages],
                "total_count": len(pages),
                "has_more": False,
            }

            response: PagesResponse = {
                "success": True,
                "data": pages_data,
                "errors": None,
            }
            return Response(response)

        response: PagesResponse = {
            "success": False,
            "data": None,
            "errors": form.errors,
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except ValidationError as e:
        return Response(
            {"success": False, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        response: PagesResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["DELETE"])
@permission_classes([IsAuthenticated])
def delete_page(request):
    """API endpoint to delete page"""
    try:
        data = request.data
        data["user"] = request.user.id
        form = DeletePageForm(data)

        if form.is_valid():
            command = DeletePageCommand(form)
            command.execute()

            response: DeleteResponse = {
                "success": True,
                "data": {"message": "Page deleted successfully"},
                "errors": None,
            }

            return Response(response)
        else:
            response: DeleteResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except ValidationError as e:
        response: DeleteResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except Exception as e:
        response: DeleteResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def get_trash(request):
    """API endpoint to list the user's soft-deleted pages and blocks."""
    try:
        data = request.query_params.copy()
        data["user"] = request.user.id
        form = ListTrashForm(data)

        if form.is_valid():
            command = ListTrashCommand(form)
            result = command.execute()

            response: TrashResponse = {
                "success": True,
                "data": result,
                "errors": None,
            }
            return Response(response)
        else:
            response: TrashResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except Exception as e:
        response: TrashResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def restore_page(request):
    """API endpoint to restore a soft-deleted page (and its blocks)."""
    try:
        data = request.data.copy()
        data["user"] = request.user.id
        form = RestorePageForm(data)

        if form.is_valid():
            RestorePageCommand(form).execute()

            response: DeleteResponse = {
                "success": True,
                "data": {"message": "Page restored successfully"},
                "errors": None,
            }
            return Response(response)
        else:
            response: DeleteResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except ValidationError as e:
        response: DeleteResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except Exception as e:
        response: DeleteResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def restore_block(request):
    """API endpoint to restore a soft-deleted block (and its subtree)."""
    try:
        data = request.data.copy()
        data["user"] = request.user.id
        form = RestoreBlockForm(data)

        if form.is_valid():
            RestoreBlockCommand(form).execute()

            response: DeleteResponse = {
                "success": True,
                "data": {"message": "Block restored successfully"},
                "errors": None,
            }
            return Response(response)
        else:
            response: DeleteResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except ValidationError as e:
        response: DeleteResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except Exception as e:
        response: DeleteResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def get_pages(request):
    """API endpoint to get user's pages"""
    try:
        data = request.query_params.copy()
        data["user"] = request.user.id
        form = GetUserPagesForm(data)

        if form.is_valid():
            command = GetUserPagesCommand(form)
            result = command.execute()

            pages_data: PagesData = {
                "pages": [page.to_dict() for page in result["pages"]],
                "total_count": result["total_count"],
                "has_more": result["has_more"],
            }

            response: PagesResponse = {
                "success": True,
                "data": pages_data,
                "errors": None,
            }

            return Response(response)
        else:
            response: PagesResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except Exception as e:
        response: PagesResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


# New block-centric API endpoints
@api_view(["GET"])
@permission_classes([IsAuthenticated])
def get_page_with_blocks(request):
    """Get a page with all its blocks"""
    try:
        data = request.query_params.copy()
        data["user"] = request.user.id
        form = GetPageWithBlocksForm(data)

        if form.is_valid():
            command = GetPageWithBlocksCommand(form)
            (
                page,
                direct_blocks,
                referenced_blocks,
                embedded_views,
            ) = command.execute()

            page_with_blocks_data = PageWithBlocksData(
                page=page.to_dict(),
                direct_blocks=[
                    BlockRepository.get_tree_dict(block) for block in direct_blocks
                ],
                referenced_blocks=[
                    BlockRepository.get_tree_dict(block, include_page_context=True)
                    for block in referenced_blocks
                ],
                embedded_views=[embed.to_dict() for embed in embedded_views],
            )

            response: GetPageWithBlocksResponse = {
                "success": True,
                "data": page_with_blocks_data,
                "errors": None,
            }

            return Response(response)
        else:
            response: GetPageWithBlocksResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except ValidationError as e:
        return Response(
            {"success": False, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        response: GetPageWithBlocksResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def create_block(request):
    """Create a new block"""
    try:
        data = request.data.copy()
        data["user"] = request.user.id

        form = CreateBlockForm(data)

        if form.is_valid():
            command = CreateBlockCommand(form)
            block = command.execute()

            response: BlockResponse = {
                "success": True,
                "data": block.to_dict(),
                "errors": None,
            }

            return Response(response)
        else:
            response: BlockResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except ValidationError as e:
        # Bad {{token}} content and similar business-rule rejections —
        # a client error, not a server fault. e.messages gives the bare
        # message strings (str(e) would wrap them in list syntax).
        return Response(
            {"success": False, "errors": {"non_field_errors": e.messages}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        response: BlockResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["PUT"])
@permission_classes([IsAuthenticated])
def update_block(request):
    """Update a block"""
    try:
        data = request.data.copy()
        data["user"] = request.user.id

        form = UpdateBlockForm(data)

        if form.is_valid():
            command = UpdateBlockCommand(form)
            block = command.execute()

            response: BlockResponse = {
                "success": True,
                "data": block.to_dict(),
                "errors": None,
            }

            return Response(response)
        else:
            response: BlockResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except BlockUpdateConflictError as e:
        # Another session changed this block since the caller loaded it.
        # Ship the current server-side block back with the 409 so the
        # client can offer a merge (keep mine / new block / take theirs)
        # instead of losing either version.
        response: BlockResponse = {
            "success": False,
            "data": e.block.to_dict(),
            "errors": {"non_field_errors": ["block was modified in another session"]},
        }
        return Response(response, status=status.HTTP_409_CONFLICT)

    except ValidationError as e:
        return Response(
            {"success": False, "errors": {"non_field_errors": e.messages}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        response: BlockResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["DELETE"])
@permission_classes([IsAuthenticated])
def delete_block(request):
    """Delete a block"""
    try:
        data = request.data.copy()
        data["user"] = request.user.id

        form = DeleteBlockForm(data)

        if form.is_valid():
            command = DeleteBlockCommand(form)
            command.execute()

            response: DeleteResponse = {
                "success": True,
                "data": {"message": "Block deleted successfully"},
                "errors": None,
            }

            return Response(response)
        else:
            response: DeleteResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except ValidationError as e:
        response: DeleteResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except Exception as e:
        response: DeleteResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def duplicate_block(request):
    """Duplicate a block (and its descendant subtree) as a new sibling
    directly below it — Cmd+D."""
    try:
        data = request.data.copy()
        data["user"] = request.user.id

        form = DuplicateBlockForm(data)

        if form.is_valid():
            command = DuplicateBlockCommand(form)
            clone = command.execute()

            response: BlockResponse = {
                "success": True,
                "data": BlockRepository.get_tree_dict(clone),
                "errors": None,
            }

            return Response(response, status=status.HTTP_201_CREATED)
        else:
            response: BlockResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except ValidationError as e:
        response: BlockResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except Exception as e:
        response: BlockResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def shift_block(request):
    """Move a block one slot up or down among its siblings.

    Accepts: {"block": "<uuid>", "direction": "up" | "down"}
    Returns the sibling group's resulting [{"uuid", "order"}].
    """
    try:
        data = request.data.copy()
        data["user"] = request.user.id

        form = ShiftBlockForm(data)

        if form.is_valid():
            siblings = ShiftBlockCommand(form).execute()
            return Response(
                {"success": True, "data": {"siblings": siblings}, "errors": None}
            )
        else:
            return Response(
                {"success": False, "data": None, "errors": form.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )

    except ValidationError as e:
        return Response(
            {"success": False, "data": None, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        return Response(
            {"success": False, "data": None, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )


@api_view(["PUT"])
@permission_classes([IsAuthenticated])
def reorder_blocks(request):
    """Batch reorder blocks in a single request.

    Accepts: {"blocks": [{"uuid": "...", "order": N}, ...]}
    """
    try:
        data = request.data.copy()
        data["user"] = request.user.id

        form = ReorderBlocksForm(data)

        if form.is_valid():
            command = ReorderBlocksCommand(form)
            command.execute()

            return Response(
                {
                    "success": True,
                    "data": {"message": "Blocks reordered successfully"},
                    "errors": None,
                }
            )
        else:
            return Response(
                {"success": False, "data": None, "errors": form.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )

    except ValidationError as e:
        return Response(
            {"success": False, "data": None, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        return Response(
            {"success": False, "data": None, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def schedule_block(request):
    """Set or clear a block's due_at, optionally adding a reminder. See
    issue #59 phase 4.
    """
    try:
        data = request.data.copy()
        data["user"] = request.user.id
        form = ScheduleBlockForm(data)

        if form.is_valid():
            block = ScheduleBlockCommand(form).execute()
            response: BlockResponse = {
                "success": True,
                "data": block.to_dict(),
                "errors": None,
            }
            return Response(response)

        response: BlockResponse = {
            "success": False,
            "data": None,
            "errors": form.errors,
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)
    except ValidationError as e:
        return Response(
            {"success": False, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )
    except Exception as e:
        response: BlockResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def set_block_completed_at(request):
    """Override a completed (done / wontdo) block's completed_at timestamp.

    Lets a user correct the recorded completion time when a block was
    carried forward for a while before being marked done.
    """
    try:
        data = request.data.copy()
        data["user"] = request.user.id
        form = SetBlockCompletedAtForm(data)

        if form.is_valid():
            block = SetBlockCompletedAtCommand(form).execute()
            response: BlockResponse = {
                "success": True,
                "data": block.to_dict(),
                "errors": None,
            }
            return Response(response)

        response: BlockResponse = {
            "success": False,
            "data": None,
            "errors": form.errors,
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)
    except ValidationError as e:
        return Response(
            {"success": False, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )
    except Exception as e:
        response: BlockResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def list_block_revisions(request):
    """A block's revision history, newest first (issue #234)."""
    try:
        data = request.query_params.copy()
        data["user"] = request.user.id
        form = ListBlockRevisionsForm(data)

        if form.is_valid():
            revisions = ListBlockRevisionsCommand(form).execute()
            response: ListBlockRevisionsResponse = {
                "success": True,
                "data": revisions,
                "errors": None,
            }
            return Response(response)

        response: ListBlockRevisionsResponse = {
            "success": False,
            "data": None,
            "errors": form.errors,
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)
    except Exception as e:
        response: ListBlockRevisionsResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def restore_block_revision(request):
    """Restore a block to a past revision's field values (issue #234).

    Writes the revision's values back onto the live block and records a
    new revision for the restore itself, so history stays append-only.
    """
    try:
        data = request.data.copy()
        data["user"] = request.user.id
        form = RestoreBlockRevisionForm(data)

        if form.is_valid():
            block = RestoreBlockRevisionCommand(form).execute()
            response: BlockResponse = {
                "success": True,
                "data": block.to_dict(),
                "errors": None,
            }
            return Response(response)

        response: BlockResponse = {
            "success": False,
            "data": None,
            "errors": form.errors,
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)
    except ValidationError as e:
        return Response(
            {"success": False, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )
    except Exception as e:
        response: BlockResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def toggle_block_todo(request):
    """Toggle a block's todo status"""
    try:
        data = request.data.copy()
        data["user"] = request.user.id

        form = ToggleBlockTodoForm(data)

        if form.is_valid():
            command = ToggleBlockTodoCommand(form)
            block = command.execute()

            response: BlockResponse = {
                "success": True,
                "data": block.to_dict(),
                "errors": None,
            }

            return Response(response)
        else:
            response: BlockResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except ValidationError as e:
        return Response(
            {"success": False, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        response: BlockResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def get_historical_data(request):
    """Get historical pages and blocks"""
    try:
        # Create and validate form
        form_data = request.query_params.copy()
        form_data["user"] = request.user.pk
        form = GetHistoricalDataForm(form_data)
        if not form.is_valid():
            response: GetHistoricalDataResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

        # Use command to get historical data
        command = GetHistoricalDataCommand(form=form)
        result: HistoricalData = command.execute()

        response: GetHistoricalDataResponse = {
            "success": True,
            "data": result,
            "errors": None,
        }

        return Response(response)

    except Exception as e:
        response: GetHistoricalDataResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def move_undone_todos(request):
    """Move past undone TODOs to current day or specified date"""
    try:
        form_data = {"user": request.user}

        # Check if target_date is provided in request data
        if hasattr(request, "data") and "target_date" in request.data:
            form_data["target_date"] = request.data["target_date"]

        form = MoveUndoneTodosForm(form_data)

        if not form.is_valid():
            response: MoveUndoneTodosResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

        command = MoveUndoneTodosCommand(form)
        result = command.execute()

        todos_data: MoveUndoneTodosData = {
            "moved_count": result["moved_count"],
            "target_page": result["target_page"],
            "moved_blocks": result["moved_blocks"],
            "message": result["message"],
        }

        response: MoveUndoneTodosResponse = {
            "success": True,
            "data": todos_data,
            "errors": None,
        }

        return Response(response)

    except Exception as e:
        response: MoveUndoneTodosResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def move_block_to_daily(request):
    """Move a single block (and its descendants) to a daily note page."""
    try:
        data = request.data.copy()
        data["user"] = request.user.id

        form = MoveBlockToDailyForm(data)

        if not form.is_valid():
            response: MoveBlockToDailyResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

        command = MoveBlockToDailyCommand(form)
        result = command.execute()

        response: MoveBlockToDailyResponse = {
            "success": True,
            "data": result,
            "errors": None,
        }
        return Response(response)

    except ValidationError as e:
        return Response(
            {"success": False, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        response: MoveBlockToDailyResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def move_block_to_page(request):
    """Move a single block (and its descendants) to an arbitrary target page."""
    try:
        data = request.data.copy()
        data["user"] = request.user.id

        form = MoveBlockToPageForm(data)

        if not form.is_valid():
            response: MoveBlockToPageResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

        result = MoveBlockToPageCommand(form).execute()

        response: MoveBlockToPageResponse = {
            "success": True,
            "data": result,
            "errors": None,
        }
        return Response(response)

    except ValidationError as e:
        return Response(
            {"success": False, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        response: MoveBlockToPageResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def run_automation(request):
    """Run one #automation block on demand (the context menu's Run action).

    Accepts ``automation_block`` (uuid) or ``automation_slug``; the run's
    outcome (including failures) is recorded on an AutomationRun and
    returned — a failed automation is a successful API call whose payload
    says status=failed, so the UI can toast the real error.
    """
    try:
        data = request.data.copy()
        data["user"] = request.user.id
        data.setdefault("trigger", "manual")

        form = RunAutomationForm(data)

        if not form.is_valid():
            return Response(
                {"success": False, "data": None, "errors": form.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )

        result = RunAutomationCommand(form).execute()
        return Response({"success": True, "data": result, "errors": None})

    except ValidationError as e:
        return Response(
            {"success": False, "data": None, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        return Response(
            {"success": False, "data": None, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def add_template_blocks_to_page(request):
    """Append a template's block tree to an existing target page."""
    try:
        data = request.data.copy()
        data["user"] = request.user.id

        form = AddTemplateBlocksToPageForm(data)
        if not form.is_valid():
            response: AddTemplateBlocksToPageResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

        result = AddTemplateBlocksToPageCommand(form).execute()
        response: AddTemplateBlocksToPageResponse = {
            "success": True,
            "data": result,
            "errors": None,
        }
        return Response(response)

    except ValidationError as e:
        return Response(
            {"success": False, "errors": {"non_field_errors": e.messages}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        response: AddTemplateBlocksToPageResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def get_graph_data(request):
    """Return the user's pages and their connections as a node/edge graph."""
    try:
        data = request.query_params.copy()
        data["user"] = request.user.id
        form = GetGraphDataForm(data)

        if not form.is_valid():
            response: GraphDataResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

        command = GetGraphDataCommand(form)
        result: GraphData = command.execute()

        response: GraphDataResponse = {
            "success": True,
            "data": result,
            "errors": None,
        }
        return Response(response)

    except Exception as e:
        response: GraphDataResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def search_pages(request):
    """API endpoint to search pages by title and slug"""
    try:
        data = request.query_params.copy()
        data["user"] = request.user.id
        form = SearchPagesForm(data)

        if form.is_valid():
            command = SearchPagesCommand(form)
            result = command.execute()

            search_data: PagesData = {
                "pages": result["pages"],
                "total_count": len(result["pages"]),
                "has_more": False,  # Since we're limiting results, we don't need pagination for search
            }

            response: PagesResponse = {
                "success": True,
                "data": search_data,
                "errors": None,
            }

            return Response(response)
        else:
            response: PagesResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

    except Exception as e:
        response: PagesResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def search_blocks(request):
    """Substring search over block content for the spotlight palette.

    Reuses SearchNotesCommand (same logic the assistant's search_notes
    tool uses) so block search stays consistent across surfaces.
    """
    try:
        data = request.query_params.copy()
        data["user"] = request.user.id
        form = SearchNotesForm(data)

        if form.is_valid():
            result = SearchNotesCommand(form).execute()
            return Response({"success": True, "data": result, "errors": None})

        return Response(
            {"success": False, "data": None, "errors": form.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )
    except Exception as e:
        return Response(
            {
                "success": False,
                "data": None,
                "errors": {"non_field_errors": [str(e)]},
            },
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def bulk_delete_blocks(request):
    """Delete a list of blocks in a single transaction."""
    try:
        data = request.data.copy()
        data["user"] = request.user.id

        form = BulkDeleteBlocksForm(data)

        if not form.is_valid():
            response: BulkDeleteBlocksResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

        command = BulkDeleteBlocksCommand(form)
        result = command.execute()

        response: BulkDeleteBlocksResponse = {
            "success": True,
            "data": result,
            "errors": None,
        }
        return Response(response)

    except ValidationError as e:
        return Response(
            {"success": False, "data": None, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        response: BulkDeleteBlocksResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


def reminder_action(request, token: str):
    """Public, no-auth handler for a reminder action click from Discord.

    Resolves `token` to a (reminder, action) pair via
    `ConsumeReminderActionCommand`. The command itself is responsible
    for authorizing the click — possession of an unguessable, single-
    use, time-bound token is the credential. The view's only job is
    HTTP shape: return the right status code and render a small
    confirmation page so the user sees something legible after the
    click instead of a JSON blob.

    Status codes mirror the command result:
      - 200: action ran (or block was already complete; no-op)
      - 404: unknown token
      - 410: token expired or already used
    """
    form = ConsumeReminderActionForm({"token": token})
    if not form.is_valid():
        # The URL pattern only matches `<str:token>`, so an invalid form
        # here means the input is too long / malformed — same UX as
        # "unknown token" from the user's POV.
        return render(
            request,
            "knowledge/reminder_action.html",
            {
                "title": "Action link not found",
                "message": "Unknown action link.",
                "block_url": "",
            },
            status=404,
        )

    result = ConsumeReminderActionCommand(form).execute()
    block_url = _block_link_for_result(result)

    status_code = {
        "executed": 200,
        "block_completed": 200,
        "not_found": 404,
        "expired": 410,
        "already_used": 410,
    }.get(result["status"], 400)

    title = {
        "executed": "Done",
        "block_completed": "Already complete",
        "not_found": "Action link not found",
        "expired": "Action link expired",
        "already_used": "Already used",
    }.get(result["status"], "")

    response = render(
        request,
        "knowledge/reminder_action.html",
        {
            "title": title,
            "message": result["detail"],
            "block_url": block_url,
        },
        status=status_code,
    )
    # Action confirmation pages are stateful (they show "executed" /
    # "expired" depending on the click), so don't let an intermediary
    # cache them.
    response["Cache-Control"] = "no-store"
    return response


def _block_link_for_result(result) -> str:
    """Build the in-app block link for the confirmation page, if we can.

    Skips when SITE_URL isn't a real http(s) URL (mirrors the embed's
    `_page_link` behavior) and when the result lacks a block — e.g.
    the token didn't resolve.
    """
    site_url = settings.SITE_URL or ""
    if not site_url.startswith(("http://", "https://")):
        return ""
    block_uuid = result.get("block_uuid")
    page_slug = result.get("page_slug")
    if not block_uuid or not page_slug:
        return ""
    base = site_url.rstrip("/")
    return f"{base}/knowledge/page/{page_slug}/#block-{block_uuid}"


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def bulk_move_blocks(request):
    """Move a list of blocks to a daily note as siblings."""
    try:
        data = request.data.copy()
        data["user"] = request.user.id

        form = BulkMoveBlocksForm(data)

        if not form.is_valid():
            response: BulkMoveBlocksResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

        command = BulkMoveBlocksCommand(form)
        result = command.execute()

        response: BulkMoveBlocksResponse = {
            "success": True,
            "data": result,
            "errors": None,
        }
        return Response(response)

    except ValidationError as e:
        return Response(
            {"success": False, "data": None, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        response: BulkMoveBlocksResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def bulk_move_blocks_to_page(request):
    """Move a list of blocks to an arbitrary target page as siblings."""
    try:
        data = request.data.copy()
        data["user"] = request.user.id

        form = BulkMoveBlocksToPageForm(data)

        if not form.is_valid():
            response: BulkMoveBlocksToPageResponse = {
                "success": False,
                "data": None,
                "errors": form.errors,
            }
            return Response(response, status=status.HTTP_400_BAD_REQUEST)

        command = BulkMoveBlocksToPageCommand(form)
        result = command.execute()

        response: BulkMoveBlocksToPageResponse = {
            "success": True,
            "data": result,
            "errors": None,
        }
        return Response(response)

    except ValidationError as e:
        return Response(
            {"success": False, "data": None, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        response: BulkMoveBlocksToPageResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(e)]},
        }
        return Response(response, status=status.HTTP_500_INTERNAL_SERVER_ERROR)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def bulk_schedule_blocks(request):
    """Set the same due date (and optional reminder) on a list of blocks.

    Mirrors single-block schedule_block, batched: when reminder_time is
    supplied each block gets a replacement pending reminder; otherwise the
    date moves and any existing pending reminder shifts to preserve its
    time-of-day. Blocks owned by another user are silently skipped.
    """
    try:
        data = request.data.copy()
        data["user"] = request.user.id

        form = BulkScheduleForm(data)
        if not form.is_valid():
            return Response(
                {"success": False, "data": None, "errors": form.errors},
                status=status.HTTP_400_BAD_REQUEST,
            )

        result = BulkScheduleCommand(form).execute()
        return Response({"success": True, "data": result, "errors": None})

    except ValidationError as e:
        return Response(
            {"success": False, "data": None, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_400_BAD_REQUEST,
        )

    except Exception as e:
        return Response(
            {"success": False, "data": None, "errors": {"non_field_errors": [str(e)]}},
            status=status.HTTP_500_INTERNAL_SERVER_ERROR,
        )


# ---------------------------------------------------------------------------
# Saved views (issue #60) — JSON CRUD + run.
# ---------------------------------------------------------------------------


def _saved_view_response(success, data=None, errors=None, http_status=None):
    response = {"success": success, "data": data, "errors": errors}
    if http_status is None:
        http_status = status.HTTP_200_OK if success else status.HTTP_400_BAD_REQUEST
    return Response(response, status=http_status)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def list_saved_views(request):
    """List the user's saved views (system + own)."""
    data = {"user": request.user.id}
    form = ListSavedViewsForm(data)
    if not form.is_valid():
        return _saved_view_response(False, errors=form.errors)
    try:
        views = ListSavedViewsCommand(form).execute()
    except ValidationError as exc:
        return _saved_view_response(False, errors={"non_field_errors": [str(exc)]})
    return _saved_view_response(True, data={"views": [v.to_dict() for v in views]})


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def get_saved_view(request):
    data = request.query_params.copy()
    data["user"] = request.user.id
    form = GetSavedViewForm(data)
    if not form.is_valid():
        return _saved_view_response(False, errors=form.errors)
    try:
        view = GetSavedViewCommand(form).execute()
    except ValidationError as exc:
        return _saved_view_response(
            False,
            errors={"non_field_errors": [str(exc)]},
            http_status=status.HTTP_404_NOT_FOUND,
        )
    return _saved_view_response(True, data=view.to_dict())


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def run_saved_view(request):
    """Compile + execute a saved view's filter, returning matched blocks."""
    data = request.query_params.copy()
    data["user"] = request.user.id
    form = RunSavedViewForm(data)
    if not form.is_valid():
        return _saved_view_response(False, errors=form.errors)
    try:
        result = RunSavedViewCommand(form).execute()
    except ValidationError as exc:
        return _saved_view_response(False, errors={"non_field_errors": [str(exc)]})
    return _saved_view_response(True, data=result)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def preview_saved_view(request):
    """Run an ad-hoc filter + sort spec without persisting (issue #106
    follow-up). The editor's Run button uses this so a draft can be
    previewed before save — otherwise the Run button would silently
    execute the old persisted spec while the user stared at fresh edits.
    """
    data = request.data.copy()
    data["user"] = request.user.id
    form = PreviewSavedViewForm(data)
    if not form.is_valid():
        return _saved_view_response(False, errors=form.errors)
    try:
        result = PreviewSavedViewCommand(form).execute()
    except ValidationError as exc:
        return _saved_view_response(False, errors={"non_field_errors": [str(exc)]})
    return _saved_view_response(True, data=result)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def create_saved_view(request):
    data = request.data.copy()
    data["user"] = request.user.id
    form = CreateSavedViewForm(data)
    if not form.is_valid():
        return _saved_view_response(False, errors=form.errors)
    try:
        view = CreateSavedViewCommand(form).execute()
    except ValidationError as exc:
        return _saved_view_response(False, errors={"non_field_errors": [str(exc)]})
    return _saved_view_response(
        True, data=view.to_dict(), http_status=status.HTTP_201_CREATED
    )


@api_view(["PUT"])
@permission_classes([IsAuthenticated])
def update_saved_view(request):
    data = request.data.copy()
    data["user"] = request.user.id
    form = UpdateSavedViewForm(data)
    if not form.is_valid():
        return _saved_view_response(False, errors=form.errors)
    try:
        view = UpdateSavedViewCommand(form).execute()
    except ValidationError as exc:
        return _saved_view_response(False, errors={"non_field_errors": [str(exc)]})
    return _saved_view_response(True, data=view.to_dict())


@api_view(["DELETE"])
@permission_classes([IsAuthenticated])
def delete_saved_view(request):
    # DELETE w/ body is non-standard but matches the existing DELETE
    # handlers in this app (delete_block, delete_page).
    data = request.data.copy() if request.data else request.query_params.copy()
    data["user"] = request.user.id
    form = DeleteSavedViewForm(data)
    if not form.is_valid():
        return _saved_view_response(False, errors=form.errors)
    try:
        DeleteSavedViewCommand(form).execute()
    except ValidationError as exc:
        return _saved_view_response(False, errors={"non_field_errors": [str(exc)]})
    return _saved_view_response(True, data={"deleted": True})


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def duplicate_saved_view(request):
    data = request.data.copy()
    data["user"] = request.user.id
    form = DuplicateSavedViewForm(data)
    if not form.is_valid():
        return _saved_view_response(False, errors=form.errors)
    try:
        view = DuplicateSavedViewCommand(form).execute()
    except ValidationError as exc:
        return _saved_view_response(False, errors={"non_field_errors": [str(exc)]})
    return _saved_view_response(
        True, data=view.to_dict(), http_status=status.HTTP_201_CREATED
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def set_saved_view_pinned(request):
    """Pin or unpin a saved view so it appears in the left-nav."""
    data = request.data.copy()
    data["user"] = request.user.id
    form = SetSavedViewPinnedForm(data)
    if not form.is_valid():
        return _saved_view_response(False, errors=form.errors)
    try:
        view = SetSavedViewPinnedCommand(form).execute()
    except ValidationError as exc:
        return _saved_view_response(False, errors={"non_field_errors": [str(exc)]})
    return _saved_view_response(True, data=view.to_dict())


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def set_saved_view_archived(request):
    """Archive or unarchive a saved view — hides it from the main list."""
    data = request.data.copy()
    data["user"] = request.user.id
    form = SetSavedViewArchivedForm(data)
    if not form.is_valid():
        return _saved_view_response(False, errors=form.errors)
    try:
        view = SetSavedViewArchivedCommand(form).execute()
    except ValidationError as exc:
        return _saved_view_response(False, errors={"non_field_errors": [str(exc)]})
    return _saved_view_response(True, data=view.to_dict())


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def list_pinned_saved_views(request):
    """List the user's pinned saved views, for the left-nav."""
    views = SavedViewRepository.list_pinned_for_user(request.user)
    return _saved_view_response(True, data={"views": [v.to_dict() for v in views]})


# ---------------------------------------------------------------------------
# Page templates (issue #106). A template is just a Page with
# page_type='template'; instantiating one duplicates its block tree into
# a new regular page. "Save as template" / "Duplicate page" share the
# same DuplicatePageCommand — only the target page_type differs.
# ---------------------------------------------------------------------------


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def duplicate_page(request):
    """Clone a page into a new page (issue #106).

    Body: {source_page_uuid, new_title?, new_page_type?}
      - omit new_page_type to duplicate as the same type (or 'page' when
        the source is a daily/template; see DuplicatePageCommand).
      - pass new_page_type='template' to "save as template".
      - pass new_page_type='page' on a template source to "use template".
    """
    data = request.data.copy()
    data["user"] = request.user.id
    form = DuplicatePageForm(data)
    if not form.is_valid():
        response: PageResponse = {
            "success": False,
            "data": None,
            "errors": form.errors,
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)
    try:
        new_page = DuplicatePageCommand(form).execute()
    except ValidationError as exc:
        response: PageResponse = {
            "success": False,
            "data": None,
            "errors": {"non_field_errors": [str(exc)]},
        }
        return Response(response, status=status.HTTP_400_BAD_REQUEST)
    response: PageResponse = {
        "success": True,
        "data": new_page.to_dict(),
        "errors": None,
    }
    return Response(response, status=status.HTTP_201_CREATED)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def list_templates(request):
    """List the user's template pages, alphabetical (issue #106)."""
    form = ListTemplatesForm({"user": request.user.id})
    if not form.is_valid():
        return Response(
            {"success": False, "data": None, "errors": form.errors},
            status=status.HTTP_400_BAD_REQUEST,
        )
    templates = ListTemplatesCommand(form).execute()
    return Response(
        {
            "success": True,
            "data": {"templates": [p.to_dict() for p in templates]},
            "errors": None,
        }
    )


# ---------------------------------------------------------------------------
# Page embedded views (issue #60 follow-up) — embeds are no longer
# Block(block_type='query'); they live in their own table and have a
# minimal CRUD surface for create / delete / update (collapsed, order)
# / reorder. See knowledge.models.PageEmbeddedView.
# ---------------------------------------------------------------------------


def _embed_response(success, data=None, errors=None, http_status=None):
    response = {"success": success, "data": data, "errors": errors}
    if http_status is None:
        http_status = status.HTTP_200_OK if success else status.HTTP_400_BAD_REQUEST
    return Response(response, status=http_status)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def create_page_embedded_view(request):
    """Embed a SavedView on a Page (idempotent on (page, saved_view))."""
    data = request.data.copy()
    data["user"] = request.user.id
    form = CreatePageEmbeddedViewForm(data)
    if not form.is_valid():
        return _embed_response(False, errors=form.errors)
    try:
        embed = CreatePageEmbeddedViewCommand(form).execute()
    except ValidationError as exc:
        return _embed_response(False, errors={"non_field_errors": [str(exc)]})
    return _embed_response(
        True, data=embed.to_dict(), http_status=status.HTTP_201_CREATED
    )


@api_view(["DELETE"])
@permission_classes([IsAuthenticated])
def delete_page_embedded_view(request):
    # Same DELETE-with-body pattern as delete_block / delete_saved_view.
    data = request.data.copy() if request.data else request.query_params.copy()
    data["user"] = request.user.id
    form = DeletePageEmbeddedViewForm(data)
    if not form.is_valid():
        return _embed_response(False, errors=form.errors)
    try:
        DeletePageEmbeddedViewCommand(form).execute()
    except ValidationError as exc:
        return _embed_response(False, errors={"non_field_errors": [str(exc)]})
    return _embed_response(True, data={"deleted": True})


@api_view(["PUT"])
@permission_classes([IsAuthenticated])
def update_page_embedded_view(request):
    """Toggle collapsed flag and/or set a single embed's order."""
    data = request.data.copy()
    data["user"] = request.user.id
    form = UpdatePageEmbeddedViewForm(data)
    if not form.is_valid():
        return _embed_response(False, errors=form.errors)
    try:
        embed = UpdatePageEmbeddedViewCommand(form).execute()
    except ValidationError as exc:
        return _embed_response(False, errors={"non_field_errors": [str(exc)]})
    return _embed_response(True, data=embed.to_dict())


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def reorder_page_embedded_views(request):
    """Bulk-reorder all embeds on a page from a single ordered uuid list."""
    data = request.data.copy()
    data["user"] = request.user.id
    form = ReorderPageEmbeddedViewsForm(data)
    if not form.is_valid():
        return _embed_response(False, errors=form.errors)
    try:
        embeds = ReorderPageEmbeddedViewsCommand(form).execute()
    except ValidationError as exc:
        return _embed_response(False, errors={"non_field_errors": [str(exc)]})
    return _embed_response(True, data={"embeds": [e.to_dict() for e in embeds]})


# ---------------------------------------------------------------------------
# Custom variables (issue #228) — user-defined {{name}} content tokens.
# ---------------------------------------------------------------------------


def _custom_variable_response(success, data=None, errors=None, http_status=None):
    response = {"success": success, "data": data, "errors": errors}
    if http_status is None:
        http_status = status.HTTP_200_OK if success else status.HTTP_400_BAD_REQUEST
    return Response(response, status=http_status)


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def list_custom_variables(request):
    form = ListCustomVariablesForm({"user": request.user.id})
    if not form.is_valid():
        return _custom_variable_response(False, errors=form.errors)
    variables = ListCustomVariablesCommand(form).execute()
    return _custom_variable_response(
        True, data={"variables": [v.to_dict() for v in variables]}
    )


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def create_custom_variable(request):
    data = request.data.copy()
    data["user"] = request.user.id
    form = CreateCustomVariableForm(data)
    if not form.is_valid():
        return _custom_variable_response(False, errors=form.errors)
    try:
        variable = CreateCustomVariableCommand(form).execute()
    except ValidationError as exc:
        return _custom_variable_response(
            False, errors={"non_field_errors": exc.messages}
        )
    return _custom_variable_response(
        True, data=variable.to_dict(), http_status=status.HTTP_201_CREATED
    )


@api_view(["PUT"])
@permission_classes([IsAuthenticated])
def update_custom_variable(request):
    data = request.data.copy()
    data["user"] = request.user.id
    form = UpdateCustomVariableForm(data)
    if not form.is_valid():
        return _custom_variable_response(False, errors=form.errors)
    try:
        variable = UpdateCustomVariableCommand(form).execute()
    except ValidationError as exc:
        return _custom_variable_response(
            False, errors={"non_field_errors": exc.messages}
        )
    return _custom_variable_response(True, data=variable.to_dict())


@api_view(["DELETE"])
@permission_classes([IsAuthenticated])
def delete_custom_variable(request):
    data = request.data.copy() if request.data else request.query_params.copy()
    data["user"] = request.user.id
    form = DeleteCustomVariableForm(data)
    if not form.is_valid():
        return _custom_variable_response(False, errors=form.errors)
    try:
        DeleteCustomVariableCommand(form).execute()
    except ValidationError as exc:
        return _custom_variable_response(
            False,
            errors={"non_field_errors": exc.messages},
            http_status=status.HTTP_404_NOT_FOUND,
        )
    return _custom_variable_response(True, data={"deleted": True})
