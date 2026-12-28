from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request

from app.models import (
    PlexPinCheckResponse,
    PlexPinResponse,
    PlexServerInput,
    PlexServersResponse,
    PlexSettingsInput,
    PlexStatusResponse,
)
from app.services.plex_service import PlexError, PlexService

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


@router.delete("", response_model=PlexStatusResponse)
async def disconnect_plex(request: Request) -> PlexStatusResponse:
    await _plex(request).disconnect()
    return _status(request)
