from django.urls import path

from . import views

app_name = "knowledge"

urlpatterns = [
    # PWA service worker - must be served at the SPA root (/knowledge/sw.js)
    # so its default scope covers the whole app; see views.service_worker.
    path("sw.js", views.service_worker, name="service_worker"),
    # Static pages
    path("", views.index, name="index"),
    path("graph/", views.index, name="graph"),
    path("page/<str:slug>/", views.index, name="page"),
    # Public share view (no auth)
    path(
        "share/<str:share_token>/",
        views.public_page,
        name="public_page",
    ),
    path(
        "share/<str:share_token>/asset/<str:asset_uuid>/",
        views.public_asset,
        name="public_asset",
    ),
    # Reminder action callback (no auth) — followed from a Discord
    # notification's "Mark done" / "Snooze" links. The token is the
    # only credential needed; see ConsumeReminderActionCommand.
    path(
        "r/<str:token>/",
        views.reminder_action,
        name="reminder_action",
    ),
    # Block-centric API endpoints
    path("api/blocks/", views.create_block, name="create_block"),
    path("api/blocks/update/", views.update_block, name="update_block"),
    path("api/blocks/delete/", views.delete_block, name="delete_block"),
    path("api/blocks/duplicate/", views.duplicate_block, name="duplicate_block"),
    path("api/blocks/reorder/", views.reorder_blocks, name="reorder_blocks"),
    path("api/blocks/shift/", views.shift_block, name="shift_block"),
    path("api/blocks/toggle-todo/", views.toggle_block_todo, name="toggle_block_todo"),
    path("api/blocks/schedule/", views.schedule_block, name="schedule_block"),
    path(
        "api/blocks/set-completed-at/",
        views.set_block_completed_at,
        name="set_block_completed_at",
    ),
    path(
        "api/blocks/revisions/",
        views.list_block_revisions,
        name="list_block_revisions",
    ),
    path(
        "api/blocks/revisions/restore/",
        views.restore_block_revision,
        name="restore_block_revision",
    ),
    path(
        "api/blocks/move-undone-todos/",
        views.move_undone_todos,
        name="move_undone_todos",
    ),
    path(
        "api/automations/run/",
        views.run_automation,
        name="run_automation",
    ),
    path(
        "api/blocks/move-to-daily/",
        views.move_block_to_daily,
        name="move_block_to_daily",
    ),
    path(
        "api/blocks/move-to-page/",
        views.move_block_to_page,
        name="move_block_to_page",
    ),
    path(
        "api/pages/add-template-blocks/",
        views.add_template_blocks_to_page,
        name="add_template_blocks_to_page",
    ),
    path(
        "api/blocks/bulk-delete/",
        views.bulk_delete_blocks,
        name="bulk_delete_blocks",
    ),
    path(
        "api/blocks/bulk-move/",
        views.bulk_move_blocks,
        name="bulk_move_blocks",
    ),
    path(
        "api/blocks/bulk-move-to-page/",
        views.bulk_move_blocks_to_page,
        name="bulk_move_blocks_to_page",
    ),
    path(
        "api/blocks/bulk-schedule/",
        views.bulk_schedule_blocks,
        name="bulk_schedule_blocks",
    ),
    # Page-centric API endpoints
    path("api/pages/", views.create_page, name="create_page"),
    path("api/pages/update/", views.update_page, name="update_page"),
    path("api/pages/share/", views.share_page, name="share_page"),
    path("api/pages/favorite/", views.set_page_favorited, name="set_page_favorited"),
    path(
        "api/pages/favorites/",
        views.get_favorited_pages,
        name="get_favorited_pages",
    ),
    path(
        "api/pages/favorites/reorder/",
        views.reorder_favorited_pages,
        name="reorder_favorited_pages",
    ),
    path("api/pages/delete/", views.delete_page, name="delete_page"),
    path("api/pages/list/", views.get_pages, name="list_pages"),
    # Trash (issue #122) — soft-deleted pages/blocks + restore actions.
    path("api/trash/", views.get_trash, name="get_trash"),
    path("api/trash/pages/restore/", views.restore_page, name="restore_page"),
    path("api/trash/blocks/restore/", views.restore_block, name="restore_block"),
    path("api/pages/search/", views.search_pages, name="search_pages"),
    # Page templates (issue #106) — templates live as Pages with
    # page_type='template'; ``duplicate`` powers both "Save as template"
    # and "Use template" by varying the target page_type.
    path("api/pages/duplicate/", views.duplicate_page, name="duplicate_page"),
    path("api/pages/templates/", views.list_templates, name="list_templates"),
    path("api/blocks/search/", views.search_blocks, name="search_blocks"),
    path("api/page/", views.get_page_with_blocks, name="get_page_with_blocks"),
    path("api/historical/", views.get_historical_data, name="get_historical_data"),
    path("api/graph/", views.get_graph_data, name="get_graph_data"),
    path("api/tag/<str:tag_name>/", views.get_tag_content, name="get_tag_content"),
    # Saved views (issue #60) — JSON CRUD + run.
    path("api/views/", views.list_saved_views, name="list_saved_views"),
    path("api/views/get/", views.get_saved_view, name="get_saved_view"),
    path("api/views/run/", views.run_saved_view, name="run_saved_view"),
    path("api/views/preview/", views.preview_saved_view, name="preview_saved_view"),
    path("api/views/create/", views.create_saved_view, name="create_saved_view"),
    path("api/views/update/", views.update_saved_view, name="update_saved_view"),
    path("api/views/delete/", views.delete_saved_view, name="delete_saved_view"),
    path(
        "api/views/duplicate/",
        views.duplicate_saved_view,
        name="duplicate_saved_view",
    ),
    path(
        "api/views/pin/",
        views.set_saved_view_pinned,
        name="set_saved_view_pinned",
    ),
    path(
        "api/views/pinned/",
        views.list_pinned_saved_views,
        name="list_pinned_saved_views",
    ),
    path(
        "api/views/archive/",
        views.set_saved_view_archived,
        name="set_saved_view_archived",
    ),
    # Page embedded views (issue #60 follow-up) — embeds live in their
    # own table and have their own CRUD endpoints.
    path("api/embeds/", views.create_page_embedded_view, name="create_embed"),
    path("api/embeds/delete/", views.delete_page_embedded_view, name="delete_embed"),
    path("api/embeds/update/", views.update_page_embedded_view, name="update_embed"),
    path(
        "api/embeds/reorder/",
        views.reorder_page_embedded_views,
        name="reorder_embeds",
    ),
    # Custom variables (issue #228) — user-defined {{name}} tokens.
    path(
        "api/custom-variables/",
        views.list_custom_variables,
        name="list_custom_variables",
    ),
    path(
        "api/custom-variables/create/",
        views.create_custom_variable,
        name="create_custom_variable",
    ),
    path(
        "api/custom-variables/update/",
        views.update_custom_variable,
        name="update_custom_variable",
    ),
    path(
        "api/custom-variables/delete/",
        views.delete_custom_variable,
        name="delete_custom_variable",
    ),
    # Standalone view page (the SPA shell catches the path; Vue routes to
    # the SavedViewPage component based on the slug).
    path("views/", views.index, name="views_index"),
    path("views/<str:slug>/", views.index, name="views_detail"),
    # All-pages browser (issue #133) — SPA shell again; app.js mounts
    # PagesListPage for this path.
    path("pages/", views.index, name="pages_index"),
    # Templates browser — SPA shell again; app.js mounts TemplatesPage
    # for this path.
    path("templates/", views.index, name="templates_index"),
]
