"""Record IDs: UUIDs that a client may create."""

from uuid import UUID, uuid4


def canonical_id(value: UUID | None) -> str:
    return str(value if value is not None else uuid4())
