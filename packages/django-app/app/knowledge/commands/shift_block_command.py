from operator import attrgetter
from typing import Dict, List

from django.db import transaction

from common.commands.abstract_base_command import AbstractBaseCommand

from ..forms.shift_block_form import ShiftBlockForm
from ..forms.touch_page_form import TouchPageForm
from ..models import Block
from ..repositories import BlockRepository
from .touch_page_command import TouchPageCommand


class ShiftBlockCommand(AbstractBaseCommand):
    """Move a block one slot up or down within its sibling group.

    The client sends a relative step instead of absolute order values,
    and the whole group is locked, re-sorted and renumbered 0..N-1
    here. That makes rapid repeated moves safe (issue #176): two
    requests can't both act on a stale snapshot because the second
    waits on the row locks and then sees the first one's result, and a
    group that already has duplicate or gapped orders heals on the
    next move instead of carrying the corruption forward.

    Returns the group's resulting ``[{"uuid", "order"}]`` in order so
    the client can reconcile its optimistic state.
    """

    def __init__(self, form: ShiftBlockForm) -> None:
        self.form = form

    def execute(self) -> List[Dict[str, object]]:
        super().execute()

        user = self.form.cleaned_data["user"]
        block: Block = self.form.cleaned_data["block"]
        step = (
            -1
            if self.form.cleaned_data["direction"] == ShiftBlockForm.DIRECTION_UP
            else 1
        )
        sort_key = attrgetter(*BlockRepository.SIBLING_SORT_FIELDS)

        with transaction.atomic():
            siblings = sorted(
                BlockRepository.get_sibling_group_for_update(block), key=sort_key
            )
            index = next(i for i, b in enumerate(siblings) if b.id == block.id)
            target = index + step
            if 0 <= target < len(siblings):
                siblings[index], siblings[target] = siblings[target], siblings[index]

            changed: List[Block] = []
            for position, sibling in enumerate(siblings):
                if sibling.order != position:
                    sibling.order = position
                    changed.append(sibling)
            if changed:
                BlockRepository.persist_block_orders(changed)

        if changed:
            touch_form = TouchPageForm(
                data={"user": user.id, "page": str(block.page.uuid)}
            )
            if touch_form.is_valid():
                TouchPageCommand(touch_form).execute()

        return [{"uuid": str(b.uuid), "order": b.order} for b in siblings]
