import pytest
from fastapi import HTTPException

from app.api.v1.import_ticktick import (
    MAX_TICKTICK_CSV_BYTES, MAX_TICKTICK_CSV_ROWS, _read_rows, import_ticktick_csv,
)


def test_ticktick_import_rejects_more_than_ten_thousand_rows():
    csv_rows = "Task Name\n" + "task\n" * (MAX_TICKTICK_CSV_ROWS + 1)

    with pytest.raises(HTTPException) as error:
        _read_rows(csv_rows.encode())

    assert error.value.status_code == 413


@pytest.mark.asyncio
async def test_ticktick_import_rejects_oversized_upload_before_database_work():
    class OversizedUpload:
        size = MAX_TICKTICK_CSV_BYTES + 1

    with pytest.raises(HTTPException) as error:
        await import_ticktick_csv(file=OversizedUpload(), user=None, session=None)

    assert error.value.status_code == 413
