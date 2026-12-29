from __future__ import annotations

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse

from app.models import (
    PlexPinCheckResponse,
    PlexPinResponse,
    PlexServerInput,
    PlexServersResponse,
    PlexSettingsInput,
    PlexStatusResponse,
)
from app.services.plex_service import STREAM_HEADERS, PlexError, PlexService

router = APIRouter(prefix="/plex", tags=["plex"])


def _plex(request: Request) -> PlexService:
    return request.app.state.plex_service


def _status(request: Request) -> PlexStatusResponse:
    return PlexStatusResponse(**_plex(request).status())


@router.get("", response_model=PlexStatusResponse)
async def get_plex_status(request: Request) -> PlexStatusResponse:
    return _status(request)


@router.post("/pin", response_model=PlexPinResponse)
async def start_plex_sign_in(request: Request) -> PlexPinResponse:
    try:
        return PlexPinResponse(**await _plex(request).start_sign_in())
    except PlexError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.post("/pin/{pin_id}/check", response_model=PlexPinCheckResponse)
async def check_plex_sign_in(pin_id: int, request: Request) -> PlexPinCheckResponse:
    try:
        return PlexPinCheckResponse(signed_in=await _plex(request).check_sign_in(pin_id))
    except PlexError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/servers", response_model=PlexServersResponse)
async def list_plex_servers(request: Request) -> PlexServersResponse:
    try:
        return PlexServersResponse(servers=await _plex(request).list_servers())
    except PlexError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.put("/server", response_model=PlexStatusResponse)
async def select_plex_server(payload: PlexServerInput, request: Request) -> PlexStatusResponse:
    try:
        await _plex(request).select_server(payload.server_id)
    except PlexError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return _status(request)


@router.post("/match", response_model=PlexStatusResponse, status_code=202)
async def start_plex_match(request: Request) -> PlexStatusResponse:
    if not _plex(request).status()["server_id"]:
        raise HTTPException(status_code=409, detail="Choose a Plex server first")
    _plex(request).start_match()
    return _status(request)


@router.patch("", response_model=PlexStatusResponse)
async def update_plex_settings(payload: PlexSettingsInput, request: Request) -> PlexStatusResponse:
    _plex(request).set_public_links(payload.public_links)
    return _status(request)


@router.get("/tracks/{release_id}/{track_index}/stream")
async def stream_plex_track(release_id: int, track_index: int, request: Request):
    """Relay one matched track's audio, so the Plex token never reaches the browser."""
    try:
        upstream, client = await _plex(request).open_track_stream(
            release_id, track_index, request.headers.get("range")
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail="This track isn't on your Plex server") from exc
    except (PlexError, httpx.HTTPError) as exc:
        raise HTTPException(status_code=502, detail="Couldn't stream this track from Plex") from exc

    async def body():
        # Close here rather than in a background task: Starlette skips those when the
        # browser hangs up, which audio players do on every seek.
        try:
            async for chunk in upstream.aiter_bytes():
                yield chunk
        finally:
            await upstream.aclose()
            await client.aclose()

    headers = {name: upstream.headers[name] for name in STREAM_HEADERS if name in upstream.headers}
    if "content-encoding" in upstream.headers:
        # The body is decoded on the way through, so the encoded length no longer applies.
        headers.pop("content-length", None)
    return StreamingResponse(body(), status_code=upstream.status_code, headers=headers)


@router.delete("", response_model=PlexStatusResponse)
async def disconnect_plex(request: Request) -> PlexStatusResponse:
    await _plex(request).disconnect()
    return _status(request)
