import threading
import time
from unittest import mock

from django.db import close_old_connections
from django.test import TestCase, TransactionTestCase

from knowledge.commands import ShiftBlockCommand
from knowledge.forms import ShiftBlockForm
from knowledge.models import Block
from knowledge.repositories import BlockRepository

from ..helpers import BlockFactory, PageFactory, UserFactory


def _shift(user, block, direction):
    form = ShiftBlockForm(
        {"user": user.id, "block": str(block.uuid), "direction": direction}
    )
    assert form.is_valid(), form.errors
    return ShiftBlockCommand(form).execute()


def _root_contents(page):
    return list(
        Block.objects.filter(page=page, parent=None)
        .order_by("order", "created_at", "id")
        .values_list("content", flat=True)
    )


def _root_orders(page):
    return list(
        Block.objects.filter(page=page, parent=None)
        .order_by("order", "created_at", "id")
        .values_list("order", flat=True)
    )


class TestShiftBlockCommand(TestCase):
    def setUp(self):
        self.user = UserFactory()
        self.page = PageFactory(user=self.user)
        self.blocks = [
            BlockFactory(user=self.user, page=self.page, content=str(i), order=i)
            for i in range(4)
        ]

    def test_moves_block_up(self):
        _shift(self.user, self.blocks[2], "up")

        self.assertEqual(_root_contents(self.page), ["0", "2", "1", "3"])
        self.assertEqual(_root_orders(self.page), [0, 1, 2, 3])

    def test_moves_block_down(self):
        _shift(self.user, self.blocks[0], "down")

        self.assertEqual(_root_contents(self.page), ["1", "0", "2", "3"])
        self.assertEqual(_root_orders(self.page), [0, 1, 2, 3])

    def test_noop_at_group_edges(self):
        _shift(self.user, self.blocks[0], "up")
        _shift(self.user, self.blocks[3], "down")

        self.assertEqual(_root_contents(self.page), ["0", "1", "2", "3"])

    def test_returns_resulting_sibling_orders(self):
        result = _shift(self.user, self.blocks[1], "up")

        self.assertEqual(
            result,
            [
                {"uuid": str(self.blocks[1].uuid), "order": 0},
                {"uuid": str(self.blocks[0].uuid), "order": 1},
                {"uuid": str(self.blocks[2].uuid), "order": 2},
                {"uuid": str(self.blocks[3].uuid), "order": 3},
            ],
        )

    def test_heals_duplicate_and_gapped_orders(self):
        # The corrupted shape from issue #176: shared values and holes.
        for block, order in zip(self.blocks, [1, 1, 3, 3]):
            Block.objects.filter(pk=block.pk).update(order=order)

        _shift(self.user, self.blocks[3], "up")

        self.assertEqual(_root_contents(self.page), ["0", "1", "3", "2"])
        self.assertEqual(_root_orders(self.page), [0, 1, 2, 3])

    def test_edge_noop_still_heals_group(self):
        for block, order in zip(self.blocks, [5, 5, 9, 12]):
            Block.objects.filter(pk=block.pk).update(order=order)

        _shift(self.user, self.blocks[0], "up")

        self.assertEqual(_root_contents(self.page), ["0", "1", "2", "3"])
        self.assertEqual(_root_orders(self.page), [0, 1, 2, 3])

    def test_child_group_is_scoped_to_its_parent(self):
        parent = self.blocks[0]
        child_a = BlockFactory(
            user=self.user, page=self.page, parent=parent, content="a", order=0
        )
        child_b = BlockFactory(
            user=self.user, page=self.page, parent=parent, content="b", order=1
        )
        other_page = PageFactory(user=self.user)
        cross_page_child = BlockFactory(
            user=self.user, page=other_page, parent=parent, content="c", order=2
        )

        _shift(self.user, cross_page_child, "up")

        for block in (child_a, child_b, cross_page_child):
            block.refresh_from_db()
        self.assertEqual(
            [child_a.order, cross_page_child.order, child_b.order], [0, 1, 2]
        )
        self.assertEqual(_root_orders(self.page), [0, 1, 2, 3])

    def test_root_group_excludes_other_pages(self):
        other_page = PageFactory(user=self.user)
        stranger = BlockFactory(user=self.user, page=other_page, order=0)

        _shift(self.user, self.blocks[1], "up")

        stranger.refresh_from_db()
        self.assertEqual(stranger.order, 0)
        self.assertEqual(_root_contents(self.page), ["1", "0", "2", "3"])

    def test_form_rejects_other_users_block(self):
        form = ShiftBlockForm(
            {
                "user": UserFactory().id,
                "block": str(self.blocks[1].uuid),
                "direction": "up",
            }
        )

        self.assertFalse(form.is_valid())
        self.assertIn("block", form.errors)

    def test_form_rejects_unknown_direction(self):
        form = ShiftBlockForm(
            {"user": self.user.id, "block": str(self.blocks[1].uuid), "direction": "x"}
        )

        self.assertFalse(form.is_valid())
        self.assertIn("direction", form.errors)


class TestShiftBlockCommandConcurrency(TransactionTestCase):
    def test_interleaved_shifts_keep_orders_contiguous(self):
        # Widen the read-to-write window so unserialized shifts would
        # reliably act on stale snapshots and collide.
        real_persist = BlockRepository.persist_block_orders

        def slow_persist(blocks):
            time.sleep(0.02)
            real_persist(blocks)

        user = UserFactory()
        page = PageFactory(user=user)
        blocks = [
            BlockFactory(user=user, page=page, content=str(i), order=i)
            for i in range(8)
        ]
        errors = []
        barrier = threading.Barrier(4)

        def worker(block, direction):
            try:
                barrier.wait()
                for _ in range(6):
                    _shift(user, block, direction)
            except Exception as exc:  # surfaced via the errors list below
                errors.append(exc)
            finally:
                close_old_connections()

        threads = [
            threading.Thread(target=worker, args=(blocks[0], "down")),
            threading.Thread(target=worker, args=(blocks[7], "up")),
            threading.Thread(target=worker, args=(blocks[3], "down")),
            threading.Thread(target=worker, args=(blocks[4], "up")),
        ]
        with mock.patch.object(
            BlockRepository, "persist_block_orders", side_effect=slow_persist
        ):
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()

        self.assertEqual(errors, [])
        self.assertEqual(_root_orders(page), list(range(8)))
        self.assertEqual(sorted(_root_contents(page)), [str(i) for i in range(8)])
