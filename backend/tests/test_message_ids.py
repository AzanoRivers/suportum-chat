"""Ids de mensaje ordenables: el desempate del historial respeta el orden de insercion."""
import uuid

from app.core.ids import new_message_id


def test_ids_are_valid_uuids_and_strictly_increasing():
    ids = [new_message_id() for _ in range(2000)]
    assert all(str(uuid.UUID(i)) == i for i in ids)
    assert all(uuid.UUID(i).version == 7 for i in ids)
    assert ids == sorted(ids)
    assert len(set(ids)) == len(ids)
