import json
from datetime import timedelta

from django.test import TestCase
from rest_framework import status
from rest_framework.authtoken.models import Token
from rest_framework.test import APIClient

from core.test.helpers import UserFactory
from knowledge.models import Block, Page
from knowledge.repositories import PageRepository
from knowledge.test.helpers import BlockFactory, PageFactory, due_dt


def _rpc(method: str, params: dict | None = None, req_id: int | str = 1) -> dict:
    msg = {"jsonrpc": "2.0", "id": req_id, "method": method}
    if params is not None:
        msg["params"] = params
    return msg


def _tool_call(name: str, arguments: dict) -> dict:
    return _rpc("tools/call", {"name": name, "arguments": arguments})


def _content_json(response_body: dict) -> dict:
    """Pull the JSON-serialized payload out of a tools/call result."""
    return json.loads(response_body["result"]["content"][0]["text"])


class MCPEndpointTestCase(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = UserFactory(email="mcp-user@example.com")

    def setUp(self):
        self.client = APIClient()
        self.token = Token.objects.create(user=self.user)
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {self.token.key}")

    # --- auth + protocol ----------------------------------------------

    def test_requires_authentication(self):
        self.client.credentials()
        response = self.client.post("/api/mcp/", _rpc("initialize"), format="json")
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_initialize_returns_server_info(self):
        response = self.client.post(
            "/api/mcp/",
            _rpc("initialize", {"protocolVersion": "2025-06-18"}),
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        body = response.json()
        self.assertEqual(body["id"], 1)
        self.assertEqual(body["result"]["protocolVersion"], "2025-06-18")
        self.assertEqual(body["result"]["serverInfo"]["name"], "brainspread")
        self.assertIn("tools", body["result"]["capabilities"])

    def test_initialize_falls_back_to_latest_version_for_unknown(self):
        response = self.client.post(
            "/api/mcp/",
            _rpc("initialize", {"protocolVersion": "1999-01-01"}),
            format="json",
        )
        self.assertEqual(response.json()["result"]["protocolVersion"], "2025-06-18")

    def test_notification_returns_no_content(self):
        # No id ⇒ notification ⇒ no body per JSON-RPC.
        response = self.client.post(
            "/api/mcp/",
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            format="json",
        )
        self.assertEqual(response.status_code, status.HTTP_204_NO_CONTENT)

    def test_unknown_method_returns_jsonrpc_error(self):
        response = self.client.post("/api/mcp/", _rpc("does/not/exist"), format="json")
        body = response.json()
        self.assertEqual(body["error"]["code"], -32601)

    def test_tools_list_includes_all_registered_tools(self):
        response = self.client.post("/api/mcp/", _rpc("tools/list"), format="json")
        names = {t["name"] for t in response.json()["result"]["tools"]}
        self.assertSetEqual(
            names,
            {
                "create_block",
                "create_page",
                "edit_block",
                "reorder_blocks",
                "list_today_todos",
                "list_overdue",
                "list_scheduled",
                "get_page",
                "get_current_time",
                "move_block_to_daily",
                "move_block_to_page",
                "run_query",
                "search_pages",
                "toggle_todo",
                "schedule_block",
                "tag_block",
                "untag_block",
                "list_automations",
                "run_automation",
            },
        )

    def test_batch_request(self):
        response = self.client.post(
            "/api/mcp/",
            [_rpc("initialize", req_id=1), _rpc("tools/list", req_id=2)],
            format="json",
        )
        body = response.json()
        self.assertEqual(len(body), 2)
        self.assertEqual({r["id"] for r in body}, {1, 2})

    # --- create_block --------------------------------------------------

    def test_create_block_defaults_to_bullet_on_today_page(self):
        response = self.client.post(
            "/api/mcp/",
            _tool_call("create_block", {"content": "random thought"}),
            format="json",
        )
        self.assertEqual(response.status_code, 200)
        payload = _content_json(response.json())
        self.assertEqual(payload["block"]["content"], "random thought")
        self.assertEqual(payload["block"]["block_type"], "bullet")
        self.assertEqual(payload["block"]["created_via"], "mcp")
        self.assertEqual(payload["page"]["page_type"], "daily")

    def test_create_block_with_explicit_block_type(self):
        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "create_block",
                {"content": "call the dentist", "block_type": "todo"},
            ),
            format="json",
        )
        payload = _content_json(response.json())
        self.assertEqual(payload["block"]["block_type"], "todo")
        self.assertEqual(payload["page"]["page_type"], "daily")
        block = Block.objects.get(uuid=payload["block"]["uuid"])
        self.assertEqual(block.user, self.user)
        self.assertEqual(block.block_type, "todo")

    def test_create_block_targets_explicit_page_slug(self):
        page = PageFactory(user=self.user, slug="project-foo", title="Project Foo")
        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "create_block",
                {"content": "design idea", "page_slug": "project-foo"},
            ),
            format="json",
        )
        payload = _content_json(response.json())
        self.assertEqual(payload["page"]["uuid"], str(page.uuid))
        self.assertEqual(payload["block"]["page_uuid"], str(page.uuid))

    def test_create_block_rejects_empty_content(self):
        response = self.client.post(
            "/api/mcp/",
            _tool_call("create_block", {"content": "   "}),
            format="json",
        )
        body = response.json()
        self.assertTrue(body["result"]["isError"])
        self.assertIn("content", body["result"]["content"][0]["text"])

    # --- create_page ---------------------------------------------------

    def test_create_page(self):
        response = self.client.post(
            "/api/mcp/",
            _tool_call("create_page", {"title": "My Plan"}),
            format="json",
        )
        payload = _content_json(response.json())
        self.assertEqual(payload["title"], "My Plan")
        self.assertEqual(payload["slug"], "my-plan")
        self.assertTrue(Page.objects.filter(user=self.user, slug="my-plan").exists())

    # --- list_today_todos ---------------------------------------------

    def test_list_today_todos_filters_to_undone(self):
        today = self.user.today()
        # Use the repository helper so this matches the same daily page
        # the view resolves via GetPageWithBlocksCommand (which keys off
        # slug=YYYY-MM-DD, not date+page_type).
        page, _ = PageRepository.get_or_create_daily_note(self.user, today)
        BlockFactory(user=self.user, page=page, content="do thing", block_type="todo")
        BlockFactory(
            user=self.user, page=page, content="already done", block_type="done"
        )
        BlockFactory(user=self.user, page=page, content="note", block_type="bullet")

        response = self.client.post(
            "/api/mcp/", _tool_call("list_today_todos", {}), format="json"
        )
        payload = _content_json(response.json())
        contents = {b["content"] for b in payload["undone_today"]}
        self.assertEqual(contents, {"do thing"})

    # --- get_page ------------------------------------------------------

    def test_get_page_by_slug_returns_blocks(self):
        page = PageFactory(user=self.user, slug="g", title="G")
        BlockFactory(user=self.user, page=page, content="hello", order=1)
        response = self.client.post(
            "/api/mcp/", _tool_call("get_page", {"slug": "g"}), format="json"
        )
        payload = _content_json(response.json())
        self.assertEqual(payload["page"]["slug"], "g")
        contents = [b["content"] for b in payload["direct_blocks"]]
        self.assertIn("hello", contents)

    def test_get_page_user_isolation(self):
        other = UserFactory(email="other@example.com")
        PageFactory(user=other, slug="secret", title="Secret")
        response = self.client.post(
            "/api/mcp/", _tool_call("get_page", {"slug": "secret"}), format="json"
        )
        # Other user's page is not visible to us.
        self.assertTrue(response.json()["result"]["isError"])

    # --- run_query -----------------------------------------------------

    def test_run_query_bare_text_finds_match(self):
        page = PageFactory(user=self.user)
        BlockFactory(user=self.user, page=page, content="meeting with bob")
        BlockFactory(user=self.user, page=page, content="grocery list")
        response = self.client.post(
            "/api/mcp/",
            _tool_call("run_query", {"query": "meeting"}),
            format="json",
        )
        payload = _content_json(response.json())
        # Bare text compiles to a content search; assert the matching
        # content shows up regardless of exact envelope.
        text = json.dumps(payload)
        self.assertIn("meeting with bob", text)
        self.assertNotIn("grocery list", text)

    # --- toggle_todo ---------------------------------------------------

    def test_toggle_todo_cycles_state(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(
            user=self.user, page=page, content="ship it", block_type="todo"
        )
        response = self.client.post(
            "/api/mcp/",
            _tool_call("toggle_todo", {"block_uuid": str(block.uuid)}),
            format="json",
        )
        payload = _content_json(response.json())
        block.refresh_from_db()
        # Toggle should leave the block in a non-`todo` state (doing or done,
        # depending on starting state) — just confirm something changed.
        self.assertNotEqual(payload["block_type"], "todo")

    def test_toggle_todo_rejects_other_users_block(self):
        other = UserFactory(email="o@example.com")
        block = BlockFactory(user=other, block_type="todo")
        response = self.client.post(
            "/api/mcp/",
            _tool_call("toggle_todo", {"block_uuid": str(block.uuid)}),
            format="json",
        )
        self.assertTrue(response.json()["result"]["isError"])

    # --- schedule_block ------------------------------------------------

    def test_schedule_block_sets_due_date(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(user=self.user, page=page, block_type="todo")
        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "schedule_block",
                {"block_uuid": str(block.uuid), "due_date": "2026-07-15"},
            ),
            format="json",
        )
        body = response.json()
        self.assertFalse(body["result"]["isError"], body)
        block.refresh_from_db()
        self.assertEqual(block._due_local_date(), "2026-07-15")

    def test_unknown_tool_returns_tool_error(self):
        response = self.client.post(
            "/api/mcp/", _tool_call("does_not_exist", {}), format="json"
        )
        body = response.json()
        self.assertTrue(body["result"]["isError"])
        self.assertIn("does_not_exist", body["result"]["content"][0]["text"])

    # --- edit_block ---------------------------------------------------

    def test_edit_block_updates_content(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(
            user=self.user, page=page, content="old text", block_type="bullet"
        )
        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "edit_block",
                {"block_uuid": str(block.uuid), "content": "new text"},
            ),
            format="json",
        )
        body = response.json()
        self.assertFalse(body["result"]["isError"], body)
        block.refresh_from_db()
        self.assertEqual(block.content, "new text")

    def test_edit_block_updates_block_type(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(
            user=self.user, page=page, content="ship it", block_type="bullet"
        )
        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "edit_block",
                {"block_uuid": str(block.uuid), "block_type": "todo"},
            ),
            format="json",
        )
        self.assertFalse(response.json()["result"]["isError"])
        block.refresh_from_db()
        self.assertEqual(block.block_type, "todo")

    def test_edit_block_preserves_parent(self):
        page = PageFactory(user=self.user)
        parent = BlockFactory(user=self.user, page=page, content="parent")
        child = BlockFactory(user=self.user, page=page, parent=parent, content="child")
        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "edit_block",
                {"block_uuid": str(child.uuid), "content": "renamed child"},
            ),
            format="json",
        )
        self.assertFalse(response.json()["result"]["isError"])
        child.refresh_from_db()
        # Content-only edit must NOT orphan the block to root.
        self.assertEqual(child.parent_id, parent.id)

    def test_edit_block_rejects_empty_payload(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(user=self.user, page=page, content="x")
        response = self.client.post(
            "/api/mcp/",
            _tool_call("edit_block", {"block_uuid": str(block.uuid)}),
            format="json",
        )
        body = response.json()
        self.assertTrue(body["result"]["isError"])
        self.assertIn("content", body["result"]["content"][0]["text"])

    def test_edit_block_user_isolation(self):
        other = UserFactory(email="o2@example.com")
        block = BlockFactory(user=other, content="theirs")
        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "edit_block",
                {"block_uuid": str(block.uuid), "content": "stolen"},
            ),
            format="json",
        )
        self.assertTrue(response.json()["result"]["isError"])
        block.refresh_from_db()
        self.assertEqual(block.content, "theirs")

    def test_edit_block_updates_order(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(user=self.user, page=page, content="x", order=0)
        response = self.client.post(
            "/api/mcp/",
            _tool_call("edit_block", {"block_uuid": str(block.uuid), "order": 3}),
            format="json",
        )
        self.assertFalse(response.json()["result"]["isError"])
        block.refresh_from_db()
        self.assertEqual(block.order, 3)

    def test_edit_block_rejects_non_integer_order(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(user=self.user, page=page, content="x", order=0)
        response = self.client.post(
            "/api/mcp/",
            _tool_call("edit_block", {"block_uuid": str(block.uuid), "order": "abc"}),
            format="json",
        )
        body = response.json()
        self.assertTrue(body["result"]["isError"])
        self.assertIn("order", body["result"]["content"][0]["text"])
        block.refresh_from_db()
        self.assertEqual(block.order, 0)

    # --- reorder_blocks ----------------------------------------------

    def test_reorder_blocks_resequences_siblings(self):
        page = PageFactory(user=self.user)
        first = BlockFactory(user=self.user, page=page, content="a", order=0)
        second = BlockFactory(user=self.user, page=page, content="b", order=1)
        third = BlockFactory(user=self.user, page=page, content="c", order=2)
        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "reorder_blocks",
                {
                    "blocks": [
                        {"block_uuid": str(third.uuid), "order": 0},
                        {"block_uuid": str(first.uuid), "order": 1},
                        {"block_uuid": str(second.uuid), "order": 2},
                    ]
                },
            ),
            format="json",
        )
        body = response.json()
        self.assertFalse(body["result"]["isError"], body)
        payload = _content_json(body)
        self.assertTrue(payload["reordered"])
        self.assertEqual(payload["count"], 3)
        first.refresh_from_db()
        second.refresh_from_db()
        third.refresh_from_db()
        self.assertEqual(third.order, 0)
        self.assertEqual(first.order, 1)
        self.assertEqual(second.order, 2)

    def test_reorder_blocks_rejects_empty_list(self):
        response = self.client.post(
            "/api/mcp/",
            _tool_call("reorder_blocks", {"blocks": []}),
            format="json",
        )
        body = response.json()
        self.assertTrue(body["result"]["isError"])
        self.assertIn("non-empty", body["result"]["content"][0]["text"])

    def test_reorder_blocks_user_isolation(self):
        other = UserFactory(email="reorder-other@example.com")
        mine = BlockFactory(user=self.user, content="mine", order=0)
        theirs = BlockFactory(user=other, content="theirs", order=0)
        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "reorder_blocks",
                {
                    "blocks": [
                        {"block_uuid": str(mine.uuid), "order": 1},
                        {"block_uuid": str(theirs.uuid), "order": 0},
                    ]
                },
            ),
            format="json",
        )
        # The whole reorder is rejected when any block isn't owned, leaving
        # every order untouched.
        self.assertTrue(response.json()["result"]["isError"])
        mine.refresh_from_db()
        theirs.refresh_from_db()
        self.assertEqual(mine.order, 0)
        self.assertEqual(theirs.order, 0)

    # --- create_block nesting ----------------------------------------

    def test_create_block_nests_under_parent_block(self):
        # The daily page must already exist for the parent to live there.
        today = self.user.today()
        page, _ = PageRepository.get_or_create_daily_note(self.user, today)
        parent = BlockFactory(user=self.user, page=page, content="parent")

        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "create_block",
                {
                    "content": "sub item",
                    "block_type": "todo",
                    "parent_block_uuid": str(parent.uuid),
                },
            ),
            format="json",
        )
        payload = _content_json(response.json())
        block = Block.objects.get(uuid=payload["block"]["uuid"])
        self.assertEqual(block.parent_id, parent.id)

    def test_create_block_rejects_parent_on_different_page(self):
        target = PageFactory(user=self.user, slug="alpha", title="Alpha")
        other_page = PageFactory(user=self.user, slug="beta", title="Beta")
        parent = BlockFactory(user=self.user, page=other_page, content="elsewhere")

        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "create_block",
                {
                    "content": "x",
                    "page_slug": "alpha",
                    "parent_block_uuid": str(parent.uuid),
                },
            ),
            format="json",
        )
        body = response.json()
        self.assertTrue(body["result"]["isError"])
        self.assertIn("different page", body["result"]["content"][0]["text"])
        # And nothing got created on the target page.
        self.assertFalse(Block.objects.filter(page=target).exists())

    # --- list_overdue --------------------------------------------------

    def test_list_overdue_returns_overdue_blocks(self):
        page = PageFactory(user=self.user)
        today = self.user.today()
        yesterday = today - timedelta(days=1)
        overdue = BlockFactory(
            user=self.user,
            page=page,
            content="overdue thing",
            block_type="todo",
            due_at=due_dt(yesterday),
        )
        # Future scheduled block — should not appear.
        BlockFactory(
            user=self.user,
            page=page,
            content="future thing",
            block_type="todo",
            due_at=due_dt(today + timedelta(days=3)),
        )

        response = self.client.post(
            "/api/mcp/", _tool_call("list_overdue", {}), format="json"
        )
        payload = _content_json(response.json())
        contents = json.dumps(payload)
        self.assertIn(str(overdue.uuid), contents)
        self.assertIn("overdue thing", contents)
        self.assertNotIn("future thing", contents)

    # --- list_scheduled -----------------------------------------------

    def test_list_scheduled_filters_by_date_range(self):
        page = PageFactory(user=self.user)
        today = self.user.today()
        in_range = BlockFactory(
            user=self.user,
            page=page,
            content="this week",
            block_type="todo",
            due_at=due_dt(today + timedelta(days=2)),
        )
        out_of_range = BlockFactory(
            user=self.user,
            page=page,
            content="next month",
            block_type="todo",
            due_at=due_dt(today + timedelta(days=30)),
        )

        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "list_scheduled",
                {
                    "start_date": today.isoformat(),
                    "end_date": (today + timedelta(days=7)).isoformat(),
                },
            ),
            format="json",
        )
        payload_text = json.dumps(_content_json(response.json()))
        self.assertIn(str(in_range.uuid), payload_text)
        self.assertNotIn(str(out_of_range.uuid), payload_text)

    # --- search_pages -------------------------------------------------

    def test_search_pages_matches_by_title(self):
        PageFactory(user=self.user, title="Vacation Plans", slug="vacation-plans")
        PageFactory(user=self.user, title="Grocery List", slug="grocery-list")

        response = self.client.post(
            "/api/mcp/",
            _tool_call("search_pages", {"query": "vacation"}),
            format="json",
        )
        payload = _content_json(response.json())
        titles = {p["title"] for p in payload["pages"]}
        self.assertIn("Vacation Plans", titles)
        self.assertNotIn("Grocery List", titles)

    def test_search_pages_user_isolation(self):
        other = UserFactory(email="o3@example.com")
        PageFactory(user=other, title="Secret Plan", slug="secret-plan")
        response = self.client.post(
            "/api/mcp/",
            _tool_call("search_pages", {"query": "secret"}),
            format="json",
        )
        payload = _content_json(response.json())
        self.assertEqual(payload["pages"], [])

    # --- tag_block / untag_block --------------------------------------

    def test_tag_block_adds_existing_tag_page(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(user=self.user, page=page, content="task")
        tag_page = PageFactory(user=self.user, title="#work", slug="work")

        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "tag_block",
                {"block_uuid": str(block.uuid), "tags": ["work"]},
            ),
            format="json",
        )
        body = response.json()
        self.assertFalse(body["result"]["isError"], body)
        self.assertIn(tag_page, block.pages.all())

    def test_tag_block_accepts_hash_prefix(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(user=self.user, page=page, content="task")
        tag_page = PageFactory(user=self.user, title="#ideas", slug="ideas")

        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "tag_block",
                {"block_uuid": str(block.uuid), "tags": ["#ideas"]},
            ),
            format="json",
        )
        self.assertFalse(response.json()["result"]["isError"])
        self.assertIn(tag_page, block.pages.all())

    def test_tag_block_creates_missing_tag_page(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(user=self.user, page=page, content="task")
        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "tag_block",
                {"block_uuid": str(block.uuid), "tags": ["doesnt-exist"]},
            ),
            format="json",
        )
        body = response.json()
        self.assertFalse(body["result"]["isError"], body)
        self.assertIn("doesnt-exist", [p.slug for p in block.pages.all()])

    def test_untag_block_removes_tag(self):
        page = PageFactory(user=self.user)
        tag_page = PageFactory(user=self.user, title="#work", slug="work")
        block = BlockFactory(user=self.user, page=page, content="task")
        block.pages.add(tag_page)
        self.assertIn(tag_page, block.pages.all())

        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "untag_block",
                {"block_uuid": str(block.uuid), "tags": ["work"]},
            ),
            format="json",
        )
        self.assertFalse(response.json()["result"]["isError"])
        self.assertNotIn(tag_page, block.pages.all())

    def test_tag_block_writes_hashtag_into_content(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(
            user=self.user, page=page, block_type="todo", content="TODO task"
        )

        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "tag_block",
                {"block_uuid": str(block.uuid), "tags": ["project-ideas"]},
            ),
            format="json",
        )
        self.assertFalse(response.json()["result"]["isError"])
        block.refresh_from_db()
        self.assertEqual(block.content, "TODO task #project-ideas")
        self.assertEqual(block.block_type, "todo")

    def test_untag_block_strips_hashtag_from_content(self):
        page = PageFactory(user=self.user)
        tag_page = PageFactory(user=self.user, title="#work", slug="work")
        block = BlockFactory(user=self.user, page=page, content="task #work")
        block.pages.add(tag_page)

        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "untag_block",
                {"block_uuid": str(block.uuid), "tags": ["work"]},
            ),
            format="json",
        )
        self.assertFalse(response.json()["result"]["isError"])
        block.refresh_from_db()
        self.assertEqual(block.content, "task")
        self.assertNotIn(tag_page, block.pages.all())

    # --- todo prefix (issue #263) --------------------------------------

    def _edit(self, block, **args):
        response = self.client.post(
            "/api/mcp/",
            _tool_call("edit_block", {"block_uuid": str(block.uuid), **args}),
            format="json",
        )
        body = response.json()
        self.assertFalse(body["result"]["isError"], body)
        block.refresh_from_db()
        return block

    def test_create_block_todo_writes_prefix(self):
        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "create_block",
                {"content": "chase the refund", "block_type": "todo"},
            ),
            format="json",
        )
        payload = _content_json(response.json())
        self.assertEqual(payload["block"]["content"], "TODO chase the refund")

    def test_edit_block_todo_with_type_and_prefixless_content(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(
            user=self.user, page=page, block_type="todo", content="TODO old"
        )

        block = self._edit(block, content="run the thing", block_type="todo")

        self.assertEqual(block.block_type, "todo")
        self.assertEqual(block.content, "TODO run the thing")

    def test_edit_block_todo_content_only_keeps_type(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(
            user=self.user, page=page, block_type="todo", content="TODO old"
        )

        block = self._edit(block, content="run the thing")

        self.assertEqual(block.block_type, "todo")
        self.assertEqual(block.content, "TODO run the thing")

    def test_edit_block_content_naming_a_state_still_switches(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(
            user=self.user, page=page, block_type="todo", content="TODO x"
        )

        block = self._edit(block, content="DONE x")

        self.assertEqual(block.block_type, "done")
        self.assertIsNotNone(block.completed_at)

    def test_edit_block_done_content_keeps_completed_at(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(
            user=self.user, page=page, block_type="todo", content="TODO x"
        )
        block = self._edit(block, block_type="done")
        stamp = block.completed_at

        block = self._edit(block, content="x with notes")

        self.assertEqual(block.block_type, "done")
        self.assertEqual(block.content, "DONE x with notes")
        self.assertEqual(block.completed_at, stamp)

    # --- get_current_time --------------------------------------------

    def test_get_current_time_returns_user_local_clock(self):
        response = self.client.post(
            "/api/mcp/", _tool_call("get_current_time", {}), format="json"
        )
        body = response.json()
        self.assertFalse(body["result"]["isError"], body)
        payload = _content_json(body)
        # Shape comes from GetCurrentTimeCommand — we just confirm the
        # date matches what user.today() resolves to right now.
        self.assertEqual(payload["date"], self.user.today().isoformat())
        self.assertIn("time", payload)
        self.assertIn("timezone", payload)

    # --- move_block_to_daily -----------------------------------------

    def test_move_block_to_daily_relocates_block(self):
        source = PageFactory(user=self.user, slug="src", title="Source")
        block = BlockFactory(
            user=self.user, page=source, content="move me", block_type="todo"
        )

        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "move_block_to_daily",
                {"block_uuid": str(block.uuid), "target_date": "tomorrow"},
            ),
            format="json",
        )
        body = response.json()
        self.assertFalse(body["result"]["isError"], body)
        payload = _content_json(body)

        # Block actually moved to a different (daily) page.
        block.refresh_from_db()
        self.assertNotEqual(block.page_id, source.id)
        self.assertEqual(block.page.page_type, "daily")
        tomorrow = self.user.today() + timedelta(days=1)
        self.assertEqual(block.page.slug, tomorrow.isoformat())
        # Source page surfaces in affected list so the UI can refresh.
        self.assertIn(str(source.uuid), payload["affected_page_uuids"])

    def test_move_block_to_daily_defaults_to_today(self):
        page = PageFactory(user=self.user, slug="src2", title="Src2")
        block = BlockFactory(user=self.user, page=page, content="x", block_type="todo")

        response = self.client.post(
            "/api/mcp/",
            _tool_call("move_block_to_daily", {"block_uuid": str(block.uuid)}),
            format="json",
        )
        self.assertFalse(response.json()["result"]["isError"])
        block.refresh_from_db()
        self.assertEqual(block.page.slug, self.user.today().isoformat())

    # --- move_block_to_page ------------------------------------------

    def _move_to_page(self, arguments: dict) -> dict:
        response = self.client.post(
            "/api/mcp/", _tool_call("move_block_to_page", arguments), format="json"
        )
        self.assertEqual(response.status_code, 200)
        return response.json()

    def test_move_block_to_page_by_slug(self):
        source = PageFactory(user=self.user, slug="daily-ish", title="Source")
        target = PageFactory(user=self.user, slug="brainspread", title="Brainspread")
        BlockFactory(user=self.user, page=target, order=1)
        block = BlockFactory(user=self.user, page=source, content="note")

        body = self._move_to_page(
            {"block_uuid": str(block.uuid), "page_slug": "brainspread"}
        )
        self.assertFalse(body["result"]["isError"], body)
        payload = _content_json(body)

        block.refresh_from_db()
        self.assertEqual(block.page_id, target.id)
        self.assertIsNone(block.parent_id)
        self.assertEqual(block.order, 2)
        self.assertTrue(payload["moved"])
        self.assertEqual(payload["target_page"]["uuid"], str(target.uuid))
        self.assertIsNone(payload["parent_block_uuid"])
        self.assertEqual(payload["order"], 2)
        self.assertSetEqual(
            set(payload["affected_page_uuids"]), {str(source.uuid), str(target.uuid)}
        )

    def test_move_block_to_page_by_uuid(self):
        source = PageFactory(user=self.user)
        target = PageFactory(user=self.user)
        block = BlockFactory(user=self.user, page=source)

        body = self._move_to_page(
            {"block_uuid": str(block.uuid), "page_uuid": str(target.uuid)}
        )
        self.assertFalse(body["result"]["isError"], body)
        block.refresh_from_db()
        self.assertEqual(block.page_id, target.id)

    def test_move_block_to_page_nests_under_parent(self):
        source = PageFactory(user=self.user)
        target = PageFactory(user=self.user, slug="project-x")
        parent = BlockFactory(user=self.user, page=target, content="Ideas")
        BlockFactory(user=self.user, page=target, parent=parent, order=1)
        block = BlockFactory(user=self.user, page=source)

        body = self._move_to_page(
            {
                "block_uuid": str(block.uuid),
                "page_slug": "project-x",
                "parent_block_uuid": str(parent.uuid),
            }
        )
        self.assertFalse(body["result"]["isError"], body)
        payload = _content_json(body)
        block.refresh_from_db()
        self.assertEqual(block.page_id, target.id)
        self.assertEqual(block.parent_id, parent.id)
        self.assertEqual(block.order, 2)
        self.assertEqual(payload["parent_block_uuid"], str(parent.uuid))

    def test_move_block_to_page_parent_only_uses_parents_page(self):
        source = PageFactory(user=self.user)
        target = PageFactory(user=self.user)
        parent = BlockFactory(user=self.user, page=target)
        block = BlockFactory(user=self.user, page=source)

        body = self._move_to_page(
            {"block_uuid": str(block.uuid), "parent_block_uuid": str(parent.uuid)}
        )
        self.assertFalse(body["result"]["isError"], body)
        block.refresh_from_db()
        self.assertEqual(block.page_id, target.id)
        self.assertEqual(block.parent_id, parent.id)

    def test_move_block_to_page_rejects_parent_on_other_page(self):
        source = PageFactory(user=self.user)
        target = PageFactory(user=self.user, slug="tgt")
        elsewhere = PageFactory(user=self.user)
        parent = BlockFactory(user=self.user, page=elsewhere)
        block = BlockFactory(user=self.user, page=source)

        body = self._move_to_page(
            {
                "block_uuid": str(block.uuid),
                "page_slug": "tgt",
                "parent_block_uuid": str(parent.uuid),
            }
        )
        self.assertTrue(body["result"]["isError"])
        block.refresh_from_db()
        self.assertEqual(block.page_id, source.id)

    def test_move_block_to_page_brings_children(self):
        source = PageFactory(user=self.user)
        target = PageFactory(user=self.user, slug="dest")
        block = BlockFactory(user=self.user, page=source)
        child = BlockFactory(user=self.user, page=source, parent=block)
        grandchild = BlockFactory(user=self.user, page=source, parent=child)

        body = self._move_to_page({"block_uuid": str(block.uuid), "page_slug": "dest"})
        self.assertFalse(body["result"]["isError"], body)
        self.assertEqual(_content_json(body)["moved_descendant_count"], 2)
        for b in (child, grandchild):
            b.refresh_from_db()
            self.assertEqual(b.page_id, target.id)
        child.refresh_from_db()
        self.assertEqual(child.parent_id, block.id)

    def test_move_block_to_page_rejects_nesting_under_own_child(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(user=self.user, page=page)
        child = BlockFactory(user=self.user, page=page, parent=block)

        body = self._move_to_page(
            {"block_uuid": str(block.uuid), "parent_block_uuid": str(child.uuid)}
        )
        self.assertTrue(body["result"]["isError"])
        block.refresh_from_db()
        self.assertIsNone(block.parent_id)

    def test_move_block_to_page_rejects_other_users_block(self):
        other = UserFactory(email="mcp-other-move@example.com")
        other_block = BlockFactory(user=other, page=PageFactory(user=other))
        PageFactory(user=self.user, slug="mine")

        body = self._move_to_page(
            {"block_uuid": str(other_block.uuid), "page_slug": "mine"}
        )
        self.assertTrue(body["result"]["isError"])
        other_block.refresh_from_db()
        self.assertEqual(other_block.page.user_id, other.id)

    def test_move_block_to_page_rejects_other_users_page(self):
        other = UserFactory(email="mcp-other-page@example.com")
        other_page = PageFactory(user=other, slug="theirs")
        source = PageFactory(user=self.user)
        block = BlockFactory(user=self.user, page=source)

        for args in (
            {"page_slug": "theirs"},
            {"page_uuid": str(other_page.uuid)},
        ):
            body = self._move_to_page({"block_uuid": str(block.uuid), **args})
            self.assertTrue(body["result"]["isError"], args)
        block.refresh_from_db()
        self.assertEqual(block.page_id, source.id)

    def test_move_block_to_page_rejects_other_users_parent(self):
        other = UserFactory(email="mcp-other-parent@example.com")
        other_parent = BlockFactory(user=other, page=PageFactory(user=other))
        source = PageFactory(user=self.user)
        block = BlockFactory(user=self.user, page=source)

        body = self._move_to_page(
            {"block_uuid": str(block.uuid), "parent_block_uuid": str(other_parent.uuid)}
        )
        self.assertTrue(body["result"]["isError"])
        block.refresh_from_db()
        self.assertEqual(block.page_id, source.id)

    def test_move_block_to_page_missing_page(self):
        block = BlockFactory(user=self.user, page=PageFactory(user=self.user))
        body = self._move_to_page(
            {"block_uuid": str(block.uuid), "page_slug": "does-not-exist"}
        )
        self.assertTrue(body["result"]["isError"])
        self.assertIn("does-not-exist", body["result"]["content"][0]["text"])

    def test_move_block_to_page_requires_a_target(self):
        block = BlockFactory(user=self.user, page=PageFactory(user=self.user))
        body = self._move_to_page({"block_uuid": str(block.uuid)})
        self.assertTrue(body["result"]["isError"])

    def test_move_block_to_page_target_date_creates_future_daily(self):
        source = PageFactory(user=self.user)
        block = BlockFactory(user=self.user, page=source)
        future = (self.user.today() + timedelta(days=9)).isoformat()
        self.assertIsNone(PageRepository.get_by_slug(future, user=self.user))

        body = self._move_to_page({"block_uuid": str(block.uuid), "target_date": "+9d"})
        self.assertFalse(body["result"]["isError"], body)
        block.refresh_from_db()
        self.assertEqual(block.page.slug, future)
        self.assertEqual(block.page.page_type, "daily")

    def test_move_block_to_page_target_date_with_parent(self):
        tomorrow = self.user.today() + timedelta(days=1)
        daily, _ = PageRepository.get_or_create_daily_note(self.user, tomorrow)
        parent = BlockFactory(user=self.user, page=daily, content="Errands")
        block = BlockFactory(user=self.user, page=PageFactory(user=self.user))

        body = self._move_to_page(
            {
                "block_uuid": str(block.uuid),
                "target_date": "tomorrow",
                "parent_block_uuid": str(parent.uuid),
            }
        )
        self.assertFalse(body["result"]["isError"], body)
        block.refresh_from_db()
        self.assertEqual(block.page_id, daily.id)
        self.assertEqual(block.parent_id, parent.id)

    def test_move_block_to_page_rejects_two_targets(self):
        block = BlockFactory(user=self.user, page=PageFactory(user=self.user))
        PageFactory(user=self.user, slug="somewhere")
        body = self._move_to_page(
            {
                "block_uuid": str(block.uuid),
                "page_slug": "somewhere",
                "target_date": "tomorrow",
            }
        )
        self.assertTrue(body["result"]["isError"])
        self.assertIn("only one", body["result"]["content"][0]["text"])

    def test_move_block_to_page_rejects_bad_target_date(self):
        block = BlockFactory(user=self.user, page=PageFactory(user=self.user))
        body = self._move_to_page(
            {"block_uuid": str(block.uuid), "target_date": "someday"}
        )
        self.assertTrue(body["result"]["isError"])
        self.assertIn("target_date", body["result"]["content"][0]["text"])

    # --- relative-date parsing ---------------------------------------

    def test_schedule_block_accepts_relative_date_token(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(user=self.user, page=page, block_type="todo")
        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "schedule_block",
                {"block_uuid": str(block.uuid), "due_date": "+3d"},
            ),
            format="json",
        )
        self.assertFalse(response.json()["result"]["isError"])
        block.refresh_from_db()
        self.assertEqual(
            block._due_local_date(),
            (self.user.today() + timedelta(days=3)).isoformat(),
        )

    def test_schedule_block_rejects_garbage_date(self):
        page = PageFactory(user=self.user)
        block = BlockFactory(user=self.user, page=page, block_type="todo")
        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "schedule_block",
                {"block_uuid": str(block.uuid), "due_date": "next blorpday"},
            ),
            format="json",
        )
        body = response.json()
        self.assertTrue(body["result"]["isError"])
        self.assertIn("due_date", body["result"]["content"][0]["text"])

    def test_get_page_accepts_relative_date_token(self):
        today = self.user.today()
        # Create yesterday's daily so it's resolvable.
        PageRepository.get_or_create_daily_note(self.user, today - timedelta(days=1))
        response = self.client.post(
            "/api/mcp/",
            _tool_call("get_page", {"date": "yesterday"}),
            format="json",
        )
        payload = _content_json(response.json())
        self.assertEqual(payload["page"]["page_type"], "daily")
        self.assertEqual(
            payload["page"]["slug"], (today - timedelta(days=1)).isoformat()
        )

    def test_list_scheduled_accepts_relative_date_tokens(self):
        page = PageFactory(user=self.user)
        today = self.user.today()
        in_range = BlockFactory(
            user=self.user,
            page=page,
            content="this week",
            block_type="todo",
            due_at=due_dt(today + timedelta(days=2)),
        )
        BlockFactory(
            user=self.user,
            page=page,
            content="far future",
            block_type="todo",
            due_at=due_dt(today + timedelta(days=30)),
        )
        response = self.client.post(
            "/api/mcp/",
            _tool_call(
                "list_scheduled",
                {"start_date": "today", "end_date": "+7d"},
            ),
            format="json",
        )
        body_text = json.dumps(_content_json(response.json()))
        self.assertIn(str(in_range.uuid), body_text)
        self.assertNotIn("far future", body_text)
