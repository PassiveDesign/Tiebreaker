"""Text as it is searched: no capitals and no marks."""

import unicodedata

_ALSO = str.maketrans({"æ": "ae", "ø": "o"})


def fold(text: str | None) -> str:
    """``ÆBLE`` and ``æble`` become the same. ``casefold`` turns ``ß`` into ``ss``."""
    if text is None:
        return ""
    # Every mark, not only those with a combining class: the web app can ask for no less.
    plain = "".join(
        mark
        for mark in unicodedata.normalize("NFKD", text)
        if not unicodedata.category(mark).startswith("M")
    )
    return plain.casefold().translate(_ALSO)
