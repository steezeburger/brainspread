from django import forms
from django.core.exceptions import ValidationError

from common.forms import BaseForm, UUIDModelChoiceField
from core.models import User
from core.repositories import UserRepository

from ..models import Block, BlockRevision
from ..repositories import BlockRepository


class ToggleBlockTodoForm(BaseForm):
    user = forms.ModelChoiceField(queryset=UserRepository.get_queryset())
    block = UUIDModelChoiceField(queryset=BlockRepository.get_queryset(), required=True)
    # Who's making this change, for BlockRevision attribution. Omitted by
    # the web UI (the command defaults to "user"); the MCP tools pass
    # their own value explicitly.
    source = forms.ChoiceField(choices=BlockRevision.SOURCE_CHOICES, required=False)
    # The block_type the caller believes it's advancing from. When it no
    # longer matches (another tab or device changed the block), the toggle
    # is skipped so a stale view can't jump a state. Optional so callers
    # that don't hold a view of the block (MCP) keep plain cycling.
    expected_block_type = forms.ChoiceField(
        choices=Block._meta.get_field("block_type").choices, required=False
    )

    def clean_block(self) -> Block:
        block = self.cleaned_data.get("block")
        user = self.cleaned_data.get("user")

        if block and user and block.user != user:
            raise ValidationError("Block not found")

        return block

    def clean_user(self) -> User:
        user = self.cleaned_data.get("user")
        if not user:
            raise ValidationError("User is required")
        return user
