"""Health check."""

from fastapi import APIRouter

from tiebreaker import __version__

router = APIRouter()


@router.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok", "version": __version__}
