"""Writes the API's OpenAPI description to a file, without starting the server.

The frontend generates its TypeScript types from this file, so the two can never
silently disagree about the shape of the data.

    python -m tools.export_openapi ../frontend/src/api/openapi.json
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from fastapi import FastAPI

from app.api.routes import info, live


def build_schema() -> dict:
    app = FastAPI(title="MedRoute AI", version="1.0.0")
    app.include_router(info.router)
    app.include_router(live.router)
    return app.openapi()


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: python -m tools.export_openapi <output file>")
    target = Path(sys.argv[1])
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(build_schema(), indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
