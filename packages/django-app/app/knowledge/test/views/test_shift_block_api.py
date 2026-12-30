from django.test import TestCase
from rest_framework import status
from rest_framework.authtoken.models import Token
from rest_framework.test import APIClient

from knowledge.test.helpers import BlockFactory, PageFactory, UserFactory


class TestShiftBlockAPI(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.user = UserFactory()
        cls.page = PageFactory(user=cls.user)
        cls.block_a = BlockFactory(user=cls.user, page=cls.page, order=0)
        cls.block_b = BlockFactory(user=cls.user, page=cls.page, order=1)

    def setUp(self):
        self.client = APIClient()
        token = Token.objects.create(user=self.user)
        self.client.credentials(HTTP_AUTHORIZATION=f"Token {token.key}")

    def test_shifts_block_and_returns_sibling_orders(self):
        response = self.client.post(
            "/knowledge/api/blocks/shift/",
            {"block": str(self.block_b.uuid), "direction": "up"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_200_OK)
        self.assertTrue(response.data["success"])
        self.assertEqual(
            response.data["data"]["siblings"],
            [
                {"uuid": str(self.block_b.uuid), "order": 0},
                {"uuid": str(self.block_a.uuid), "order": 1},
            ],
        )

    def test_returns_400_for_other_users_block(self):
        other = BlockFactory(user=UserFactory(), order=0)

        response = self.client.post(
            "/knowledge/api/blocks/shift/",
            {"block": str(other.uuid), "direction": "up"},
            format="json",
        )

        self.assertEqual(response.status_code, status.HTTP_400_BAD_REQUEST)
        self.assertFalse(response.data["success"])
