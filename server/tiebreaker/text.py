"""Text as it is searched: no capitals and no marks."""

import unicodedata

_ALSO = str.maketrans({"æ": "ae", "ø": "o"})


def fold(text: str | None) -> str:
    """``ÆBLE`` and ``æble`` become the same. ``casefold`` turns ``ß`` into ``ss``."""
    if text is None:
        return ""
    plain = "".join(
        mark for mark in unicodedata.normalize("NFKD", text) if not unicodedata.combining(mark)
    )
    return plain.casefold().translate(_ALSO)
