from django import forms
from django.core.exceptions import ValidationError

from common.forms import BaseForm, UUIDModelChoiceField
from core.models import User
from core.repositories import UserRepository

from ..models import Block
from ..repositories import BlockRepository


class ShiftBlockForm(BaseForm):
    """Move a block one slot up or down among its siblings (Alt+Shift+Up/Down)."""

    DIRECTION_UP = "up"
    DIRECTION_DOWN = "down"

    user = forms.ModelChoiceField(queryset=UserRepository.get_queryset())
    block = UUIDModelChoiceField(queryset=BlockRepository.get_queryset(), required=True)
    direction = forms.ChoiceField(
        choices=[(DIRECTION_UP, DIRECTION_UP), (DIRECTION_DOWN, DIRECTION_DOWN)]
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
