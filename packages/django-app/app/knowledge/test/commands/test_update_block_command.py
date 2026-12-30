from datetime import timedelta
from unittest.mock import Mock, patch

from django.core.exceptions import ValidationError
from django.test import TestCase
from django.utils import timezone

from assets.models import Asset
from knowledge.commands import (
    BlockUpdateConflictError,
    CreateBlockCommand,
    UpdateBlockCommand,
)
from knowledge.forms import CreateBlockForm, UpdateBlockForm
from knowledge.models import Reminder

from ..helpers import BlockFactory, PageFactory, UserFactory


class TestUpdateBlockCommand(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = UserFactory()
        cls.page = PageFactory(user=cls.user)
        cls.block = BlockFactory(page=cls.page, user=cls.user)

    def test_should_auto_detect_todo_when_content_changes_to_todo_prefix(self):
        """Test that updating content to 'TODO:' changes block type to todo"""
        form_data = {
            "user": self.user.id,
            "block": str(self.block.uuid),
            "content": "TODO: Buy groceries",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        updated_block = command.execute()

        self.assertEqual(updated_block.block_type, "todo")
        self.assertEqual(updated_block.content, "TODO: Buy groceries")

    def test_should_auto_detect_todo_when_content_changes_to_checkbox_empty(self):
        """Test that updating content to '[ ]' changes block type to todo"""
        form_data = {
            "user": self.user.id,
            "block": str(self.block.uuid),
            "content": "[ ] Complete project",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        updated_block = command.execute()

        self.assertEqual(updated_block.block_type, "todo")

    def test_should_auto_detect_done_when_content_changes_to_checkbox_checked(self):
        """Test that updating content to '[x]' changes block type to done"""
        form_data = {
            "user": self.user.id,
            "block": str(self.block.uuid),
            "content": "[x] Finished task",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        updated_block = command.execute()

        self.assertEqual(updated_block.block_type, "done")

    def test_should_auto_detect_done_when_content_changes_to_unicode_checkbox(self):
        """Test that updating content to '☑' changes block type to done"""
        form_data = {
            "user": self.user.id,
            "block": str(self.block.uuid),
            "content": "☑ Unicode done item",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        updated_block = command.execute()

        self.assertEqual(updated_block.block_type, "done")

    def test_should_change_from_todo_to_done_via_content_update(self):
        """Test changing from TODO to DONE by updating content"""
        # First create a todo block
        form_data = {
            "user": self.user.id,
            "page": self.page.uuid,
            "content": "TODO: Task to complete",
        }
        form = CreateBlockForm(form_data)
        form.is_valid()
        create_command = CreateBlockCommand(form)
        todo_block = create_command.execute()
        self.assertEqual(todo_block.block_type, "todo")

        # Then update content to mark as done
        form_data = {
            "user": self.user.id,
            "block": str(todo_block.uuid),
            "content": "[x] Task completed",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        update_command = UpdateBlockCommand(form)
        updated_block = update_command.execute()

        self.assertEqual(updated_block.block_type, "done")
        self.assertEqual(updated_block.content, "[x] Task completed")

    def test_should_stamp_completed_at_when_content_transitions_to_done(self):
        """Updating an empty bullet to start with 'DONE' must stamp
        completed_at. This is the real editor flow — Enter creates an
        empty bullet, then typing 'DONE shipped it' routes through
        UpdateBlockCommand. Without this stamp the block reads as done
        but stays invisible to 'done this week' queries."""
        form_data = {
            "user": self.user.id,
            "page": self.page.uuid,
            "content": "",
        }
        form = CreateBlockForm(form_data)
        form.is_valid()
        bullet = CreateBlockCommand(form).execute()
        self.assertEqual(bullet.block_type, "bullet")
        self.assertIsNone(bullet.completed_at)

        form_data = {
            "user": self.user.id,
            "block": str(bullet.uuid),
            "content": "DONE shipped it",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        updated = UpdateBlockCommand(form).execute()

        self.assertEqual(updated.block_type, "done")
        self.assertIsNotNone(updated.completed_at)

    def test_should_clear_completed_at_when_content_leaves_done(self):
        """The reverse: editing a done block's content so it no longer
        starts with 'DONE' must clear completed_at."""
        form_data = {
            "user": self.user.id,
            "page": self.page.uuid,
            "content": "DONE shipped it",
        }
        form = CreateBlockForm(form_data)
        form.is_valid()
        done_block = CreateBlockCommand(form).execute()
        self.assertEqual(done_block.block_type, "done")
        self.assertIsNotNone(done_block.completed_at)

        form_data = {
            "user": self.user.id,
            "block": str(done_block.uuid),
            "content": "TODO actually still working on it",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        updated = UpdateBlockCommand(form).execute()

        self.assertEqual(updated.block_type, "todo")
        self.assertIsNone(updated.completed_at)

    def test_should_change_from_later_to_todo_via_content_update(self):
        """Editing "LATER x" to "TODO x" must move the type to todo. The
        later state is itself enterable by typing "LATER", so content
        edits have to be able to detect their way back out of it too."""
        later_block = BlockFactory(
            page=self.page,
            user=self.user,
            content="LATER write the report",
            block_type="later",
        )

        form_data = {
            "user": self.user.id,
            "block": str(later_block.uuid),
            "content": "TODO write the report",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        updated_block = UpdateBlockCommand(form).execute()

        self.assertEqual(updated_block.block_type, "todo")
        self.assertEqual(updated_block.content, "TODO write the report")

    def test_should_change_from_later_to_bullet_when_keyword_removed(self):
        """Removing the LATER keyword entirely demotes the block to a
        bullet, matching the todo/doing/done behavior."""
        later_block = BlockFactory(
            page=self.page,
            user=self.user,
            content="LATER write the report",
            block_type="later",
        )

        form_data = {
            "user": self.user.id,
            "block": str(later_block.uuid),
            "content": "write the report",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        updated_block = UpdateBlockCommand(form).execute()

        self.assertEqual(updated_block.block_type, "bullet")

    def test_should_clear_completed_at_when_content_leaves_wontdo(self):
        """wontdo is a terminal state — editing it back to "TODO x" must
        clear completed_at along with the type change."""
        form_data = {
            "user": self.user.id,
            "page": self.page.uuid,
            "content": "WONTDO chase that lead",
        }
        form = CreateBlockForm(form_data)
        form.is_valid()
        wontdo_block = CreateBlockCommand(form).execute()
        self.assertEqual(wontdo_block.block_type, "wontdo")
        self.assertIsNotNone(wontdo_block.completed_at)

        form_data = {
            "user": self.user.id,
            "block": str(wontdo_block.uuid),
            "content": "TODO chase that lead",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        updated_block = UpdateBlockCommand(form).execute()

        self.assertEqual(updated_block.block_type, "todo")
        self.assertIsNone(updated_block.completed_at)

    def test_should_not_override_heading_block_type(self):
        """Test that auto-detection doesn't override heading type"""
        # Create a heading block
        form_data = {
            "user": self.user.id,
            "page": self.page.uuid,
            "content": "# Heading",
            "block_type": "heading",
        }
        form = CreateBlockForm(form_data)
        form.is_valid()
        create_command = CreateBlockCommand(form)
        heading_block = create_command.execute()

        # Update content to TODO pattern - should NOT change type
        form_data = {
            "user": self.user.id,
            "block": str(heading_block.uuid),
            "content": "TODO: This should stay a heading",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        updated_block = command.execute()

        self.assertEqual(updated_block.block_type, "heading")

    def test_should_not_override_code_block_type(self):
        """Test that auto-detection doesn't override code type"""
        # Create a code block
        form_data = {
            "user": self.user.id,
            "page": self.page.uuid,
            "content": "console.log('hello')",
            "block_type": "code",
        }
        form = CreateBlockForm(form_data)
        form.is_valid()
        create_command = CreateBlockCommand(form)
        code_block = create_command.execute()

        # Update content to TODO pattern - should NOT change type
        form_data = {
            "user": self.user.id,
            "block": str(code_block.uuid),
            "content": "[ ] This should stay code",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        updated_block = command.execute()

        self.assertEqual(updated_block.block_type, "code")

    def test_should_change_to_bullet_when_no_pattern_matches(self):
        """Test that todo/done block types change to bullet when content doesn't match patterns"""
        # Start with a todo block
        form_data = {
            "user": self.user.id,
            "page": self.page.uuid,
            "content": "TODO: Original task",
        }
        form = CreateBlockForm(form_data)
        form.is_valid()
        create_command = CreateBlockCommand(form)
        todo_block = create_command.execute()
        self.assertEqual(todo_block.block_type, "todo")

        # Update to regular content - should change to bullet type
        form_data = {
            "user": self.user.id,
            "block": str(todo_block.uuid),
            "content": "Just regular content now",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        updated_block = command.execute()

        self.assertEqual(updated_block.block_type, "bullet")

    def test_should_not_auto_detect_when_content_not_updated(self):
        """Test that auto-detection only happens when content is updated"""
        # Create a bullet block
        original_block = self.block

        # Update other field, not content
        form_data = {
            "user": self.user.id,
            "block": str(original_block.uuid),
            "order": 5,
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        updated_block = command.execute()

        # Block type should remain unchanged
        self.assertEqual(updated_block.block_type, "bullet")
        self.assertEqual(updated_block.order, 5)

    def test_should_handle_empty_content_update(self):
        """Test that updating to empty content preserves block type"""
        form_data = {
            "user": self.user.id,
            "block": str(self.block.uuid),
            "content": "",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        updated_block = command.execute()

        self.assertEqual(updated_block.block_type, "bullet")
        self.assertEqual(updated_block.content, "")

    def test_should_raise_validation_error_for_nonexistent_block(self):
        """Test that updating nonexistent block raises ValidationError"""
        form_data = {
            "user": self.user.id,
            "block": "nonexistent-uuid",
            "content": "New content",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)

        with self.assertRaises(ValidationError):
            command.execute()

    def test_should_be_case_insensitive_for_todo_detection(self):
        """Test that TODO detection is case insensitive in updates"""
        test_cases = [
            ("todo: lowercase", "todo"),
            ("TODO: uppercase", "todo"),
            ("Todo: mixed case", "todo"),
        ]

        for content, expected_type in test_cases:
            with self.subTest(content=content):
                form_data = {
                    "user": self.user.id,
                    "block": str(self.block.uuid),
                    "content": content,
                }
                form = UpdateBlockForm(form_data)
                form.is_valid()
                command = UpdateBlockCommand(form)
                updated_block = command.execute()
                self.assertEqual(updated_block.block_type, expected_type)

    @patch("knowledge.commands.update_block_command.SyncBlockTagsCommand")
    def test_should_call_set_tags_from_content_when_content_updated(
        self, mock_sync_command_class
    ):
        """Test that tags are extracted when content is updated"""
        mock_sync_command = Mock()
        mock_sync_command_class.return_value = mock_sync_command

        form_data = {
            "user": self.user.id,
            "block": str(self.block.uuid),
            "content": "TODO: Buy #groceries and #food",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        updated_block = command.execute()

        # Verify that SyncBlockTagsCommand was instantiated and executed
        mock_sync_command_class.assert_called_once()
        mock_sync_command.execute.assert_called_once()

    @patch("knowledge.commands.update_block_command.SyncBlockTagsCommand")
    def test_should_not_call_set_tags_from_content_when_content_not_updated(
        self, mock_sync_command_class
    ):
        """Test that tag extraction is skipped when content isn't updated"""
        form_data = {
            "user": self.user.id,
            "block": str(self.block.uuid),
            "order": 10,
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        updated_block = command.execute()

        # Verify that SyncBlockTagsCommand was not called when content wasn't updated
        mock_sync_command_class.assert_not_called()

    @patch("knowledge.commands.update_block_command.SyncBlockTagsCommand")
    def test_should_skip_tag_extraction_for_code_blocks(self, mock_sync_command_class):
        """Updating a code block shouldn't trigger tag sync on code content"""
        form_data = {
            "user": self.user.id,
            "block": str(self.block.uuid),
            "content": "#include <stdio.h>\nint main() {}",
            "block_type": "code",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        command.execute()

        mock_sync_command_class.assert_not_called()

    def test_should_preserve_properties_for_code_blocks(self):
        """Code block properties survive the no-key-extraction path on update"""
        form_data = {
            "user": self.user.id,
            "block": str(self.block.uuid),
            "content": "x = 1\nkey:: value",
            "block_type": "code",
            "properties": {"language": "python"},
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        block = command.execute()

        block.refresh_from_db()
        self.assertEqual(block.block_type, "code")
        self.assertEqual(block.properties, {"language": "python"})

    def test_should_persist_collapsed_true(self):
        """Collapsing a block should persist to the database"""
        form_data = {
            "user": self.user.id,
            "block": str(self.block.uuid),
            "collapsed": True,
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        block = command.execute()

        block.refresh_from_db()
        self.assertTrue(block.collapsed)

    def test_should_persist_collapsed_false(self):
        """Expanding a previously collapsed block should persist to the database"""
        self.block.collapsed = True
        self.block.save()

        form_data = {
            "user": self.user.id,
            "block": str(self.block.uuid),
            "collapsed": False,
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        block = command.execute()

        block.refresh_from_db()
        self.assertFalse(block.collapsed)

    def test_should_not_change_collapsed_when_not_provided(self):
        """Updating other fields should not reset collapsed state"""
        self.block.collapsed = True
        self.block.save()

        form_data = {
            "user": self.user.id,
            "block": str(self.block.uuid),
            "content": "updated content",
        }
        form = UpdateBlockForm(form_data)
        form.is_valid()
        command = UpdateBlockCommand(form)
        block = command.execute()

        block.refresh_from_db()
        self.assertTrue(block.collapsed)
        self.assertEqual(block.content, "updated content")

    def test_should_attach_asset_to_existing_block(self):
        """Updating with an asset uuid attaches the asset to the block."""
        asset = Asset.objects.create(
            user=self.user,
            asset_type=Asset.ASSET_TYPE_BLOCK_ATTACHMENT,
            file_type=Asset.FILE_TYPE_IMAGE,
            mime_type="image/png",
        )
        form = UpdateBlockForm(
            {
                "user": self.user.id,
                "block": str(self.block.uuid),
                "asset": str(asset.uuid),
                "content_type": "image",
            }
        )
        self.assertTrue(form.is_valid(), form.errors)
        block = UpdateBlockCommand(form).execute()

        block.refresh_from_db()
        self.assertEqual(block.asset_id, asset.id)
        self.assertEqual(block.content_type, "image")

    def test_should_reject_asset_owned_by_other_user_on_update(self):
        other_user = UserFactory()
        asset = Asset.objects.create(
            user=other_user,
            asset_type=Asset.ASSET_TYPE_UPLOAD,
            file_type=Asset.FILE_TYPE_IMAGE,
        )
        form = UpdateBlockForm(
            {
                "user": self.user.id,
                "block": str(self.block.uuid),
                "asset": str(asset.uuid),
            }
        )
        self.assertFalse(form.is_valid())
        self.assertIn("asset", form.errors)

    def test_should_detach_asset_when_explicitly_cleared(self):
        """Sending an empty asset clears the FK rather than ignoring it."""
        asset = Asset.objects.create(
            user=self.user,
            asset_type=Asset.ASSET_TYPE_BLOCK_ATTACHMENT,
            file_type=Asset.FILE_TYPE_IMAGE,
        )
        self.block.asset = asset
        self.block.save()

        form = UpdateBlockForm(
            {
                "user": self.user.id,
                "block": str(self.block.uuid),
                "asset": "",
            }
        )
        self.assertTrue(form.is_valid(), form.errors)
        block = UpdateBlockCommand(form).execute()

        block.refresh_from_db()
        self.assertIsNone(block.asset_id)

    def test_should_leave_asset_alone_when_field_omitted(self):
        """Omitting `asset` from the payload must not reset an existing FK."""
        asset = Asset.objects.create(
            user=self.user,
            asset_type=Asset.ASSET_TYPE_BLOCK_ATTACHMENT,
            file_type=Asset.FILE_TYPE_IMAGE,
        )
        self.block.asset = asset
        self.block.save()

        form = UpdateBlockForm(
            {
                "user": self.user.id,
                "block": str(self.block.uuid),
                "content": "just touching content",
            }
        )
        self.assertTrue(form.is_valid(), form.errors)
        block = UpdateBlockCommand(form).execute()

        block.refresh_from_db()
        self.assertEqual(block.asset_id, asset.id)

    def test_should_preserve_ui_managed_properties_on_content_edit(self):
        """A content edit must not clobber UI-managed properties (image
        resize width, "show as raw" render flag). Both live in the same
        JSON blob as content-derived `key:: value` properties, but they
        aren't represented in text, so the content-driven extractor that
        runs on every UpdateBlock has to leave them alone."""
        self.block.properties = {
            "size": {"width": 240},
            "render": "raw",
        }
        self.block.save()

        form = UpdateBlockForm(
            {
                "user": self.user.id,
                "block": str(self.block.uuid),
                "content": "now with words but no key:: value syntax",
            }
        )
        self.assertTrue(form.is_valid(), form.errors)
        UpdateBlockCommand(form).execute()

        self.block.refresh_from_db()
        self.assertEqual(self.block.properties.get("size"), {"width": 240})
        self.assertEqual(self.block.properties.get("render"), "raw")

    def test_should_merge_content_properties_with_ui_managed_ones(self):
        """When the user adds a `priority:: high` line to content, the
        extractor should add that key without dropping a previously
        set image width."""
        self.block.properties = {"size": {"width": 180}}
        self.block.save()

        form = UpdateBlockForm(
            {
                "user": self.user.id,
                "block": str(self.block.uuid),
                "content": "rework intro\npriority:: high",
            }
        )
        self.assertTrue(form.is_valid(), form.errors)
        UpdateBlockCommand(form).execute()

        self.block.refresh_from_db()
        self.assertEqual(self.block.properties.get("priority"), "high")
        self.assertEqual(self.block.properties.get("size"), {"width": 180})

    def test_should_preserve_parent_on_properties_only_update(self):
        """A partial update that omits `parent` (e.g. the image resize
        handle persisting `properties.size`) must leave nesting alone.
        The command used to re-root the block whenever the key was
        missing, which silently flattened nested blocks on every
        properties-only save."""
        parent = BlockFactory(page=self.page, user=self.user)
        child = BlockFactory(page=self.page, user=self.user, parent=parent)

        form = UpdateBlockForm(
            {
                "user": self.user.id,
                "block": str(child.uuid),
                "properties": {"size": {"width": 320}},
            }
        )
        self.assertTrue(form.is_valid(), form.errors)
        UpdateBlockCommand(form).execute()

        child.refresh_from_db()
        self.assertEqual(child.parent_id, parent.id)
        self.assertEqual(child.properties.get("size"), {"width": 320})

    def test_should_raise_conflict_when_expected_content_is_stale(self):
        """A save carrying an expected_content baseline that no longer
        matches the stored content must 409 instead of clobbering the
        other session's edit."""
        block = BlockFactory(page=self.page, user=self.user, content="edited elsewhere")

        form = UpdateBlockForm(
            {
                "user": self.user.id,
                "block": str(block.uuid),
                "content": "my stale tab's version",
                "expected_content": "what my tab loaded this morning",
            }
        )
        self.assertTrue(form.is_valid(), form.errors)

        with self.assertRaises(BlockUpdateConflictError) as ctx:
            UpdateBlockCommand(form).execute()

        # The exception carries the current server block so the API can
        # return it with the 409, and nothing was written.
        self.assertEqual(str(ctx.exception.block.uuid), str(block.uuid))
        block.refresh_from_db()
        self.assertEqual(block.content, "edited elsewhere")

    def test_should_save_when_expected_content_matches(self):
        block = BlockFactory(page=self.page, user=self.user, content="original")

        form = UpdateBlockForm(
            {
                "user": self.user.id,
                "block": str(block.uuid),
                "content": "updated from a fresh tab",
                "expected_content": "original",
            }
        )
        self.assertTrue(form.is_valid(), form.errors)
        updated = UpdateBlockCommand(form).execute()

        self.assertEqual(updated.content, "updated from a fresh tab")

    def test_should_treat_empty_expected_content_as_a_real_baseline(self):
        """An empty-string baseline is meaningful — the tab loaded an
        empty block. If someone else has since filled it in, that's a
        conflict, not a free pass."""
        block = BlockFactory(
            page=self.page, user=self.user, content="filled in elsewhere"
        )

        form = UpdateBlockForm(
            {
                "user": self.user.id,
                "block": str(block.uuid),
                "content": "typed into what I thought was empty",
                "expected_content": "",
            }
        )
        self.assertTrue(form.is_valid(), form.errors)

        with self.assertRaises(BlockUpdateConflictError):
            UpdateBlockCommand(form).execute()

    def test_should_skip_conflict_check_when_expected_content_omitted(self):
        """Callers that don't opt in (property saves, indent/outdent,
        forced overwrites) keep last-write-wins semantics."""
        block = BlockFactory(page=self.page, user=self.user, content="edited elsewhere")

        form = UpdateBlockForm(
            {
                "user": self.user.id,
                "block": str(block.uuid),
                "content": "forced overwrite",
            }
        )
        self.assertTrue(form.is_valid(), form.errors)
        updated = UpdateBlockCommand(form).execute()

        self.assertEqual(updated.content, "forced overwrite")

    def test_should_clear_parent_on_explicit_null(self):
        """Submitting `parent: null` is still the outdent path — the
        omitted-key behavior above must not swallow explicit clears."""
        parent = BlockFactory(page=self.page, user=self.user)
        child = BlockFactory(page=self.page, user=self.user, parent=parent)

        form = UpdateBlockForm(
            {
                "user": self.user.id,
                "block": str(child.uuid),
                "parent": None,
            }
        )
        self.assertTrue(form.is_valid(), form.errors)
        UpdateBlockCommand(form).execute()

        child.refresh_from_db()
        self.assertIsNone(child.parent_id)


class TestExplicitBlockTypeWins(TestCase):
    """Issue #204: an explicitly submitted block_type must not be silently
    overwritten by content auto-detect (which is the editor's contract for
    content-only saves). The type change delegates to SetBlockTypeCommand,
    so completed_at stamping and content-prefix maintenance apply."""

    @classmethod
    def setUpTestData(cls):
        cls.user = UserFactory()
        cls.page = PageFactory(user=cls.user)

    def _update(self, block, **fields):
        form = UpdateBlockForm(
            {"user": self.user.id, "block": str(block.uuid), **fields}
        )
        self.assertTrue(form.is_valid(), form.errors)
        return UpdateBlockCommand(form).execute()

    def test_content_and_explicit_type_in_one_call(self):
        block = BlockFactory(page=self.page, user=self.user, block_type="bullet")

        updated = self._update(block, content="test chore", block_type="done")

        self.assertEqual(updated.block_type, "done")
        self.assertIsNotNone(updated.completed_at)
        self.assertTrue(updated.content.startswith("DONE "))

    def test_explicit_type_only_stamps_completed_at(self):
        block = BlockFactory(
            page=self.page, user=self.user, block_type="todo", content="ship it"
        )

        updated = self._update(block, block_type="done")

        self.assertEqual(updated.block_type, "done")
        self.assertIsNotNone(updated.completed_at)

    def test_content_only_save_still_auto_detects(self):
        block = BlockFactory(page=self.page, user=self.user, block_type="bullet")

        updated = self._update(block, content="TODO write docs")

        self.assertEqual(updated.block_type, "todo")

    def test_explicit_same_type_keeps_completed_at(self):
        block = BlockFactory(
            page=self.page, user=self.user, block_type="todo", content="a #x b"
        )
        done = self._update(block, block_type="done")
        stamp = done.completed_at

        updated = self._update(done, content="a b", block_type="done")

        self.assertEqual(updated.block_type, "done")
        self.assertEqual(updated.completed_at, stamp)


class TestUpdateBlockTokenExpansion(TestCase):
    """Content {{tokens}} resolve when an edit saves (issue #140)."""

    @classmethod
    def setUpTestData(cls):
        cls.user = UserFactory()
        cls.page = PageFactory(user=cls.user, page_type="daily")

    def _update(self, block, content):
        form = UpdateBlockForm(
            {
                "user": self.user.id,
                "block": str(block.uuid),
                "content": content,
            }
        )
        self.assertTrue(form.is_valid(), form.errors)
        return UpdateBlockCommand(form).execute()

    def test_should_expand_tokens_on_content_update(self):
        block = BlockFactory(page=self.page, user=self.user, content="plain")
        updated = self._update(block, "reviewed on {{today}}")
        self.assertEqual(
            updated.content, f"reviewed on {self.user.today().isoformat()}"
        )

    def test_should_keep_tokens_dormant_on_template_pages(self):
        template = PageFactory(user=self.user, page_type="template")
        block = BlockFactory(page=template, user=self.user, content="plain")
        updated = self._update(block, "reviewed on {{today}}")
        self.assertEqual(updated.content, "reviewed on {{today}}")

    def test_should_skip_expansion_for_code_blocks(self):
        block = BlockFactory(
            page=self.page, user=self.user, block_type="code", content="x"
        )
        updated = self._update(block, "render({{today}})")
        self.assertEqual(updated.content, "render({{today}})")

    def test_should_keep_tokens_dormant_for_automation_hashtag(self):
        block = BlockFactory(page=self.page, user=self.user, content="plain")
        updated = self._update(
            block,
            "Ping sweep #automation\ntrigger:: manual\nfor:: 5,10,15\n"
            'action:: create_block "ping {{item}}" on today',
        )
        self.assertIn("{{item}}", updated.content)

    def test_should_keep_tokens_dormant_on_automations_page(self):
        automations_page = PageFactory(
            user=self.user, slug="automation", title="Automations"
        )
        block = BlockFactory(page=automations_page, user=self.user, content="plain")
        updated = self._update(block, 'action:: create_block "{{block.tag}}" on today')
        self.assertIn("{{block.tag}}", updated.content)

    def test_unknown_token_rejects_the_save(self):
        block = BlockFactory(page=self.page, user=self.user, content="before")
        with self.assertRaises(ValidationError) as caught:
            self._update(block, "hello {{blorp}}")
        self.assertIn("{{blorp}}", str(caught.exception))
        block.refresh_from_db()
        self.assertEqual(block.content, "before")


class TestReparentOrderAppends(TestCase):
    """Joining a different sibling group without an explicit order must
    append — carrying the old group's order into the new one regenerated
    the duplicate-order bug through the edit path (the AI edit_block
    handler sends parent_uuid with no order)."""

    @classmethod
    def setUpTestData(cls):
        cls.user = UserFactory()
        cls.page = PageFactory(user=cls.user)

    def _update(self, block, **fields):
        form = UpdateBlockForm(
            {"user": self.user.id, "block": str(block.uuid), **fields}
        )
        self.assertTrue(form.is_valid(), form.errors)
        return UpdateBlockCommand(form).execute()

    def test_reparent_without_order_appends_to_new_group(self):
        new_parent = BlockFactory(user=self.user, page=self.page, content="p", order=0)
        BlockFactory(
            user=self.user, page=self.page, parent=new_parent, content="c0", order=0
        )
        mover = BlockFactory(user=self.user, page=self.page, content="m", order=0)

        updated = self._update(mover, parent=str(new_parent.uuid))

        self.assertEqual(updated.parent_id, new_parent.id)
        self.assertEqual(updated.order, 1)

    def test_reroot_without_order_appends_to_root_group(self):
        parent = BlockFactory(user=self.user, page=self.page, content="p", order=0)
        BlockFactory(user=self.user, page=self.page, content="r1", order=1)
        child = BlockFactory(
            user=self.user, page=self.page, parent=parent, content="c", order=0
        )

        updated = self._update(child, parent=None)

        self.assertIsNone(updated.parent_id)
        self.assertEqual(updated.order, 2)

    def test_reparent_with_explicit_order_is_honored(self):
        new_parent = BlockFactory(user=self.user, page=self.page, content="p", order=0)
        BlockFactory(
            user=self.user, page=self.page, parent=new_parent, content="c0", order=0
        )
        mover = BlockFactory(user=self.user, page=self.page, content="m", order=5)

        updated = self._update(mover, parent=str(new_parent.uuid), order=0)

        self.assertEqual(updated.parent_id, new_parent.id)
        self.assertEqual(updated.order, 0)

    def test_unchanged_parent_keeps_order(self):
        parent = BlockFactory(user=self.user, page=self.page, content="p", order=0)
        child = BlockFactory(
            user=self.user, page=self.page, parent=parent, content="c", order=3
        )

        updated = self._update(child, parent=str(parent.uuid), content="c edited")

        self.assertEqual(updated.order, 3)


class TestStatePrefixFollowsType(TestCase):
    """Issue #263: todo-family content always carries its state keyword,
    so a later content-only save can't auto-detect the block back to a
    bullet."""

    @classmethod
    def setUpTestData(cls):
        cls.user = UserFactory()
        cls.page = PageFactory(user=cls.user)

    def _update(self, block, **fields):
        form = UpdateBlockForm(
            {"user": self.user.id, "block": str(block.uuid), **fields}
        )
        self.assertTrue(form.is_valid(), form.errors)
        return UpdateBlockCommand(form).execute()

    def test_same_explicit_type_adds_missing_prefix(self):
        block = BlockFactory(
            page=self.page, user=self.user, block_type="todo", content="TODO old"
        )

        updated = self._update(block, content="run the thing", block_type="todo")

        self.assertEqual(updated.block_type, "todo")
        self.assertEqual(updated.content, "TODO run the thing")

    def test_prefix_survives_a_later_content_only_save(self):
        block = BlockFactory(
            page=self.page, user=self.user, block_type="todo", content="TODO old"
        )
        updated = self._update(block, content="run the thing", block_type="todo")

        again = self._update(updated, content=f"{updated.content} today")

        self.assertEqual(again.block_type, "todo")

    def test_explicit_type_only_heals_prefixless_content(self):
        block = BlockFactory(
            page=self.page, user=self.user, block_type="todo", content="ship it"
        )

        updated = self._update(block, block_type="todo")

        self.assertEqual(updated.content, "TODO ship it")

    def test_type_change_on_prefixless_content_adds_new_prefix(self):
        block = BlockFactory(
            page=self.page, user=self.user, block_type="todo", content="ship it"
        )

        updated = self._update(block, block_type="doing")

        self.assertEqual(updated.content, "DOING ship it")

    def test_explicit_type_swaps_a_mismatched_keyword(self):
        block = BlockFactory(
            page=self.page, user=self.user, block_type="later", content="LATER x"
        )

        updated = self._update(block, content="TODO: x", block_type="later")

        self.assertEqual(updated.content, "LATER: x")

    def test_done_content_edit_keeps_completed_at(self):
        block = BlockFactory(
            page=self.page, user=self.user, block_type="todo", content="TODO x"
        )
        done = self._update(block, block_type="done")
        stamp = done.completed_at

        updated = self._update(done, content="x with notes", block_type="done")

        self.assertEqual(updated.content, "DONE x with notes")
        self.assertEqual(updated.completed_at, stamp)

    def test_non_state_type_content_is_untouched(self):
        block = BlockFactory(
            page=self.page, user=self.user, block_type="heading", content="old"
        )

        updated = self._update(block, content="Title", block_type="heading")

        self.assertEqual(updated.content, "Title")


class TestContentDrivenTypeChange(TestCase):
    """Issue #266: a type change read from content (typing "DONE x" in
    the editor) goes through SetBlockTypeCommand, so it handles
    completed_at and pending reminders the same as an explicit change."""

    @classmethod
    def setUpTestData(cls):
        cls.user = UserFactory()
        cls.page = PageFactory(user=cls.user)

    def _update(self, block, **fields):
        form = UpdateBlockForm(
            {"user": self.user.id, "block": str(block.uuid), **fields}
        )
        self.assertTrue(form.is_valid(), form.errors)
        return UpdateBlockCommand(form).execute()

    def _block_with_reminder(self, content, block_type, **reminder_fields):
        block = BlockFactory(
            page=self.page, user=self.user, block_type=block_type, content=content
        )
        reminder = Reminder.objects.create(
            block=block,
            fire_at=timezone.now() + timedelta(hours=1),
            **reminder_fields,
        )
        return block, reminder

    def test_typing_done_skips_pending_reminder(self):
        block, reminder = self._block_with_reminder("TODO ship it", "todo")

        updated = self._update(block, content="DONE ship it")

        reminder.refresh_from_db()
        self.assertEqual(updated.block_type, "done")
        self.assertEqual(reminder.status, Reminder.STATUS_SKIPPED)
        self.assertIsNotNone(reminder.sent_at)
        self.assertIsNone(updated.to_dict()["pending_reminder_date"])

    def test_typing_done_on_a_bullet_skips_pending_reminder(self):
        block, reminder = self._block_with_reminder("ship it", "bullet")

        self._update(block, content="DONE ship it")

        reminder.refresh_from_db()
        self.assertEqual(reminder.status, Reminder.STATUS_SKIPPED)

    def test_typing_wontdo_skips_pending_reminder(self):
        block, reminder = self._block_with_reminder("TODO ship it", "todo")

        self._update(block, content="WONTDO ship it")

        reminder.refresh_from_db()
        self.assertEqual(reminder.status, Reminder.STATUS_SKIPPED)

    def test_checked_checkbox_skips_pending_reminder(self):
        block, reminder = self._block_with_reminder("[ ] ship it", "todo")

        self._update(block, content="[x] ship it")

        reminder.refresh_from_db()
        self.assertEqual(reminder.status, Reminder.STATUS_SKIPPED)

    def test_open_state_change_keeps_reminder_pending(self):
        for content in ["DOING ship it", "LATER ship it", "ship it"]:
            with self.subTest(content=content):
                block, reminder = self._block_with_reminder("TODO ship it", "todo")

                self._update(block, content=content)

                reminder.refresh_from_db()
                self.assertEqual(reminder.status, Reminder.STATUS_PENDING)
                self.assertIsNone(reminder.sent_at)

    def test_done_to_wontdo_does_not_restamp_completed_at(self):
        block = BlockFactory(
            page=self.page, user=self.user, block_type="todo", content="TODO x"
        )
        done = self._update(block, content="DONE x")
        stamp = done.completed_at

        updated = self._update(done, content="WONTDO x")

        self.assertEqual(updated.block_type, "wontdo")
        self.assertEqual(updated.completed_at, stamp)

    def test_leaving_done_does_not_resurrect_skipped_reminder(self):
        block, reminder = self._block_with_reminder("TODO ship it", "todo")
        self._update(block, content="DONE ship it")

        self._update(block, content="TODO ship it")

        reminder.refresh_from_db()
        self.assertEqual(reminder.status, Reminder.STATUS_SKIPPED)

    def test_sent_reminder_is_left_alone(self):
        sent_at = timezone.now() - timedelta(hours=1)
        block, reminder = self._block_with_reminder(
            "TODO ship it",
            "todo",
            status=Reminder.STATUS_SENT,
            sent_at=sent_at,
        )

        self._update(block, content="DONE ship it")

        reminder.refresh_from_db()
        self.assertEqual(reminder.status, Reminder.STATUS_SENT)
        self.assertEqual(reminder.sent_at, sent_at)

    def test_typed_content_is_kept_as_is(self):
        # The content already names the new state, so the type change
        # must not rewrite it (no keyword swap deeper in the text, no
        # keyword prepended to a checkbox).
        cases = [
            ("todo", "TODO x", "DONE finish the TODO list"),
            ("bullet", "x", "[x] x"),
            ("todo", "TODO x", "done: x"),
            ("bullet", "x", "☑ x"),
        ]
        for old_type, old_content, new_content in cases:
            with self.subTest(new_content=new_content):
                block = BlockFactory(
                    page=self.page,
                    user=self.user,
                    block_type=old_type,
                    content=old_content,
                )

                updated = self._update(block, content=new_content)

                self.assertEqual(updated.content, new_content)

    def test_records_a_single_revision(self):
        block = BlockFactory(
            page=self.page, user=self.user, block_type="todo", content="TODO x"
        )

        self._update(block, content="DONE x")

        revision = block.revisions.get()
        self.assertEqual(revision.content, "TODO x")
        self.assertEqual(revision.block_type, "todo")
        self.assertIsNone(revision.completed_at)
