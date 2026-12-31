from datetime import timedelta
from typing import List, TypedDict

from django.utils import timezone

from common.commands.abstract_base_command import AbstractBaseCommand

from ..forms.get_historical_data_form import GetHistoricalDataForm
from ..models import PageData
from ..repositories.block_repository import BlockRepository
from ..repositories.page_repository import PageRepository


class GetHistoricalDataCommand(AbstractBaseCommand):
    """Command to retrieve historical pages and blocks data"""

    def __init__(self, form: GetHistoricalDataForm):
        self.form = form

    def execute(self) -> "HistoricalData":
        """Execute the command and return historical data"""
        super().execute()

        days_back = self.form.cleaned_data.get("days_back") or 30
        limit = self.form.cleaned_data.get("limit") or 50
        user = self.form.cleaned_data.get("user")

        end_date = timezone.now()
        start_date = end_date - timedelta(days=days_back)

        # Days is the time window, limit caps how many pages come back.
        pages = list(
            PageRepository.get_recent_pages(user=user, limit=limit, since=start_date)
        )
        recent_blocks = BlockRepository.get_recent_blocks_for_pages(
            [page.id for page in pages], 3
        )

        pages_data = []
        for page in pages:
            page_data = page.to_dict()
            page_data["recent_blocks"] = [
                block.to_dict() for block in recent_blocks.get(page.id, [])
            ]
            pages_data.append(page_data)

        return HistoricalData(
            pages=pages_data,
            date_range=DateRangeData(
                start=start_date.isoformat(),
                end=end_date.isoformat(),
                days_back=days_back,
            ),
        )


class DateRangeData(TypedDict):
    start: str
    end: str
    days_back: int


class HistoricalData(TypedDict):
    pages: List[PageData]
    date_range: DateRangeData
