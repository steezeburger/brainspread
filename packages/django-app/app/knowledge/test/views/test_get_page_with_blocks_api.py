from datetime import timedelta

from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone
from rest_framework import status
from rest_framework.authtoken.models import Token
from rest_framework.test import APIClient

from knowledge.repositories import PageRepository
from knowledge.test.helpers import BlockFactory, PageFactory, UserFactory


class GetPageWithBlocksReferencedChildrenTestCase(TestCase):
    """Referenced (linked) blocks should carry their nested children so a
    tag page can expand a tagged block and reveal its sub-blocks.
    """

    @classmethod
    def setUpTestData(cls):
        cls.user = UserFactory(email="owner@example.com")
        # The tag page the user navigates to (e.g. "mental health").
        cls.tag_page = PageFactory(
            user=cls.user, title="Mental Health", slug="mental-health"
        )
        # A note on another page tagged with the tag page, with children.
        cls.source_page = PageFactory(user=cls.user, title="Journal", slug="journal")
        cls.parent = BlockFactory(
            user=cls.user, page=cls.source_page, content="some note #mental-health"
        )
        cls.parent.pages.add(cls.tag_page)
        cls.child = BlockFactory(
            user=cls.user,
            page=cls.source_page,
            parent=cls.parent,
            content="a child detail",
            order=0,
        )

    def setUp(self):
        self.client = APIClient()
        token = Token.objects.create(user=self.user)
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {token.key}")

    def test_referenced_block_includes_children(self):
        response = self.client.get("/knowledge/api/page/?slug=mental-health")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertTrue(response.data["success"])

        referenced = response.data["data"]["referenced_blocks"]
        self.assertEqual(len(referenced), 1)

        ref_block = referenced[0]
        self.assertEqual(ref_block["uuid"], str(self.parent.uuid))
        self.assertIsNotNone(ref_block["children"])
        self.assertEqual(len(ref_block["children"]), 1)
        self.assertEqual(ref_block["children"][0]["uuid"], str(self.child.uuid))
        self.assertEqual(ref_block["children"][0]["content"], "a child detail")

    def test_child_tagged_alongside_ancestor_is_not_duplicated(self):
        # The child is ALSO tagged with the same page. It already shows up
        # nested under its tagged parent, so it must not appear again as its
        # own top-level reference entry.
        self.child.pages.add(self.tag_page)

        response = self.client.get("/knowledge/api/page/?slug=mental-health")
        self.assertEqual(response.status_code, status.HTTP_200_OK)

        referenced = response.data["data"]["referenced_blocks"]
        top_level_uuids = [b["uuid"] for b in referenced]
        # Only the parent surfaces at top level; the child is deduped.
        self.assertEqual(top_level_uuids, [str(self.parent.uuid)])
        # ...but it's still reachable nested under the parent.
        self.assertEqual(referenced[0]["children"][0]["uuid"], str(self.child.uuid))

    def test_deeply_nested_tagged_descendant_is_deduped(self):
        # parent (tagged) -> child (untagged) -> grandchild (tagged).
        # The grandchild's ancestor is tagged, so it's deduped even though
        # the intermediate child isn't tagged.
        grandchild = BlockFactory(
            user=self.user,
            page=self.source_page,
            parent=self.child,
            content="a grandchild detail",
            order=0,
        )
        grandchild.pages.add(self.tag_page)

        response = self.client.get("/knowledge/api/page/?slug=mental-health")
        self.assertEqual(response.status_code, status.HTTP_200_OK)

        referenced = response.data["data"]["referenced_blocks"]
        top_level_uuids = [b["uuid"] for b in referenced]
        self.assertEqual(top_level_uuids, [str(self.parent.uuid)])


class DeletedNestedBlockDropsFromPageApiTestCase(TestCase):
    """End-to-end regression: deleting a nested block through the API and
    then re-fetching the page (simulating a browser refresh) must not
    show the deleted block. This was broken by Block.get_children()
    reading the raw reverse FK manager, which isn't is_active-filtered —
    only root-level blocks (fetched via BlockRepository.get_root_blocks())
    correctly disappeared after a delete."""

    @classmethod
    def setUpTestData(cls):
        cls.user = UserFactory(email="owner2@example.com")
        cls.page = PageFactory(user=cls.user, title="Notes", slug="notes")
        cls.parent = BlockFactory(user=cls.user, page=cls.page, content="parent")
        cls.child = BlockFactory(
            user=cls.user, page=cls.page, parent=cls.parent, content="child", order=0
        )

    def setUp(self):
        self.client = APIClient()
        token = Token.objects.create(user=self.user)
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {token.key}")

    def test_deleted_nested_block_is_gone_after_refetch(self):
        delete_response = self.client.delete(
            "/knowledge/api/blocks/delete/",
            {"block": str(self.child.uuid)},
            format="json",
        )
        self.assertEqual(delete_response.status_code, status.HTTP_200_OK)
        self.assertTrue(delete_response.data["success"])

        refetch = self.client.get("/knowledge/api/page/?slug=notes")
        self.assertEqual(refetch.status_code, status.HTTP_200_OK)

        direct_blocks = refetch.data["data"]["direct_blocks"]
        parent_data = next(
            b for b in direct_blocks if b["uuid"] == str(self.parent.uuid)
        )
        child_uuids = {c["uuid"] for c in parent_data["children"]}
        self.assertNotIn(str(self.child.uuid), child_uuids)


class GetPageWithBlocksQueryCountTestCase(TestCase):
    """Loading a page must not cost queries per block: the tree is loaded a
    depth level at a time, so query count tracks nesting depth, not size."""

    @classmethod
    def setUpTestData(cls):
        cls.user = UserFactory(email="perf@example.com")
        cls.page = PageFactory(user=cls.user, title="Big", slug="big")
        cls.tag_page = PageFactory(user=cls.user, title="Tag", slug="tag")

    def setUp(self):
        self.client = APIClient()
        token = Token.objects.create(user=self.user)
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {token.key}")

    def _grow(self, roots):
        start = getattr(self, "_roots", 0)
        self._roots = start + roots
        for i in range(start, start + roots):
            root = BlockFactory(user=self.user, page=self.page, order=i)
            root.pages.add(self.tag_page)
            for j in range(2):
                child = BlockFactory(
                    user=self.user, page=self.page, parent=root, order=j
                )
                BlockFactory(user=self.user, page=self.page, parent=child, order=0)

    def _count(self, slug):
        with CaptureQueriesContext(connection) as ctx:
            response = self.client.get(f"/knowledge/api/page/?slug={slug}")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        return len(ctx.captured_queries), response.data["data"]

    def test_query_count_does_not_grow_with_block_count(self):
        self._grow(2)
        small_direct, _ = self._count("big")
        small_refs, _ = self._count("tag")

        self._grow(20)
        big_direct, data = self._count("big")
        big_refs, tag_data = self._count("tag")

        self.assertEqual(len(data["direct_blocks"]), 22)
        self.assertEqual(len(data["direct_blocks"][0]["children"]), 2)
        self.assertEqual(len(data["direct_blocks"][0]["children"][0]["children"]), 1)
        self.assertEqual(len(tag_data["referenced_blocks"]), 22)
        self.assertEqual(big_direct, small_direct)
        self.assertEqual(big_refs, small_refs)


class HistoricalDataQueryCountTestCase(TestCase):
    """The left nav's recent pages list loads on every page; its block
    previews must not cost queries per page."""

    def setUp(self):
        self.user = UserFactory(email="hist@example.com")
        self.client = APIClient()
        token = Token.objects.create(user=self.user)
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {token.key}")

    def _add_pages(self, start, n):
        for i in range(start, start + n):
            page = PageFactory(user=self.user, title=f"p{i}", slug=f"p{i}")
            for j in range(4):
                BlockFactory(user=self.user, page=page, order=j)

    def _count(self):
        with CaptureQueriesContext(connection) as ctx:
            response = self.client.get("/knowledge/api/historical/")
        self.assertEqual(response.status_code, status.HTTP_200_OK)
        return len(ctx.captured_queries), response.data["data"]

    def test_query_count_does_not_grow_with_pages(self):
        self._add_pages(0, 2)
        small, _ = self._count()
        self._add_pages(2, 10)
        big, data = self._count()

        self.assertEqual(big, small)
        self.assertEqual(len(data["pages"]), 12)
        self.assertTrue(all(len(p["recent_blocks"]) == 3 for p in data["pages"]))

    def test_days_is_a_time_window_and_limit_caps_pages(self):
        self._add_pages(0, 5)
        old = PageRepository.get_by_slug("p0", self.user)
        PageRepository.get_queryset().filter(pk=old.pk).update(
            modified_at=timezone.now() - timedelta(days=10)
        )

        response = self.client.get("/knowledge/api/historical/?days_back=7")
        slugs = {p["slug"] for p in response.data["data"]["pages"]}
        self.assertNotIn("p0", slugs)
        self.assertEqual(len(slugs), 4)

        response = self.client.get("/knowledge/api/historical/?days_back=30&limit=2")
        self.assertEqual(len(response.data["data"]["pages"]), 2)
