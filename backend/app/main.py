"""The MedRoute AI web server.

Run it from the backend folder:

    uvicorn app.main:app --port 8700 --reload

Interactive API documentation is then at http://localhost:8700/docs
"""

from __future__ import annotations

import asyncio
import logging
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from pathlib import PurePosixPath

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.types import Scope

from app.api.routes import auth, info, live, portals
from app.api.services import Services, build_services
from app.core.params import REPO_ROOT
from app.core.params import DATA_DIR
from app.core.settings import Settings, get_settings

log = logging.getLogger("medroute")

FRONTEND_BUILD = REPO_ROOT / "frontend" / "dist"


class Dashboard(StaticFiles):
    """The built dashboard, served so that a browser never shows an out-of-date copy.

    The page itself must be checked with the server every time: after the dashboard is
    rebuilt, a browser that kept the old page would go on showing the old app. The
    script and style files have a fingerprint in their names, so they can be kept.
    """

    async def get_response(self, path: str, scope: Scope) -> Response:
        try:
            response = await super().get_response(path, scope)
        except StarletteHTTPException as error:
            # BrowserRouter paths such as /crew and /hospital-management are client
            # routes. Serve the app shell on reload, while preserving real 404s for
            # missing assets and files.
            if error.status_code != 404 or PurePosixPath(path).suffix:
                raise
            response = await super().get_response("index.html", scope)
        if response.headers.get("content-type", "").startswith("text/html"):
            response.headers["Cache-Control"] = "no-cache"
        return response


def _failure(status: int, message: str) -> JSONResponse:
    return JSONResponse(
        status_code=status, content={"success": False, "data": None, "error": message}
    )


def _readable(error: RequestValidationError) -> str:
    """Turn pydantic's error list into one sentence a person can act on."""
    parts = []
    for item in error.errors()[:3]:
        field = ".".join(str(p) for p in item["loc"] if p not in ("body", "query", "path"))
        parts.append(f"{field}: {item['msg']}" if field else item["msg"])
    return "; ".join(parts) or "The request was not valid."


def _auth_secret(settings: Settings) -> str:
    if settings.auth_secret:
        return settings.auth_secret
    path = DATA_DIR / "auth.secret"
    try:
        return path.read_text(encoding="utf-8").strip()
    except FileNotFoundError:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        secret = secrets.token_urlsafe(48)
        path.write_text(secret, encoding="utf-8")
        return secret


def create_app(settings: Settings | None = None, services: Services | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        app.state.services = services or build_services(settings)
        clock = asyncio.create_task(app.state.services.runner.run())
        log.info("MedRoute AI is running for %s.", app.state.services.city.name)
        try:
            yield
        finally:
            clock.cancel()
            with suppress(asyncio.CancelledError):
                await clock

    app = FastAPI(
        title="MedRoute AI",
        version="1.0.0",
        description="Decision support for choosing an ambulance's destination hospital. "
        "A prototype running on simulated data; not a medical device.",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_origin_regex=r"https://[a-zA-Z0-9-]+\.vercel\.app|http://(localhost|127\.0\.0\.1)(:\d+)?",
        allow_methods=["GET", "POST", "DELETE", "PATCH", "PUT"],
        allow_headers=["Content-Type", "Authorization"],
    )

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, error: StarletteHTTPException) -> JSONResponse:
        return _failure(error.status_code, str(error.detail))

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, error: RequestValidationError) -> JSONResponse:
        return _failure(422, _readable(error))

    @app.exception_handler(Exception)
    async def unexpected_error(request: Request, error: Exception) -> JSONResponse:
        log.exception("Unhandled error on %s %s", request.method, request.url.path)
        return _failure(500, "Something went wrong on the server. The details are in its log.")

    app.state.auth_secret = _auth_secret(settings)
    app.state.dispatcher_invite_code = settings.dispatcher_invite_code

    app.include_router(auth.router)
    app.include_router(portals.router)
    app.include_router(info.router)
    app.include_router(live.router)

    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "DELETE"], include_in_schema=False)
    async def unknown_api_route(rest: str) -> JSONResponse:
        raise HTTPException(status_code=404, detail=f"There is no API route /api/{rest}.")

    if FRONTEND_BUILD.is_dir():  # serve the built dashboard from the same server
        app.mount("/", Dashboard(directory=FRONTEND_BUILD, html=True), name="dashboard")
    return app


app = create_app()
