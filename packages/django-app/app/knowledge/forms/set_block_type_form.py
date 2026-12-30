from django import forms
from django.core.exceptions import ValidationError

from common.forms import BaseForm, UUIDModelChoiceField
from core.models import User
from core.repositories import UserRepository

from ..models import Block, BlockRevision
from ..repositories import BlockRepository


class SetBlockTypeForm(BaseForm):
    user = forms.ModelChoiceField(queryset=UserRepository.get_queryset())
    block = UUIDModelChoiceField(queryset=BlockRepository.get_queryset(), required=True)
    block_type = forms.ChoiceField(
        choices=Block._meta.get_field("block_type").choices, required=True
    )
    # Who's making this change, for BlockRevision attribution. Omitted by
    # the web UI (the command defaults to "user"); automation / the AI
    # chat / MCP tools pass their own value explicitly.
    source = forms.ChoiceField(choices=BlockRevision.SOURCE_CHOICES, required=False)
    # Set by UpdateBlockCommand when the type was read from content it
    # just saved: that content already names the new state, so it's kept
    # as typed, and the caller records one revision for the whole edit.
    from_content = forms.BooleanField(required=False)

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
