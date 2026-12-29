from __future__ import annotations

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse

from app.models import (
    BackCoverResponse,
    CoverApplyInput,
    CoverAuditInfo,
    CoverCandidate,
    CoverCandidatesResponse,
    CoverOverrideResponse,
    CoverPaletteInfo,
    CoverPaletteResponse,
    CoverUploadInput,
    GatefoldResponse,
    MediaArtInfo,
    MediaArtStateInput,
    MediaArtStateResponse,
    SleevePhotoInput,
    discogs_image_url,
)
from app.services.cover_service import (
    ALLOWED_THUMB_WIDTHS,
    CoverError,
    CoverFetchError,
    audit_release_cover,
    effective_cover_url,
)
from app.services.discogs_client import DiscogsError
from app.services.media_art import release_media_art_state

router = APIRouter(prefix="/covers", tags=["covers"])


@router.get("/{release_id}/release-images")
async def get_release_images(release_id: int, request: Request) -> list[dict[str, str]]:
    if not request.app.state.store.get_release_by_id(release_id):
        raise HTTPException(status_code=404, detail=f"Release {release_id} not found")
    client = request.app.state.discogs_client
    if not client.is_configured:
        raise HTTPException(status_code=503, detail="Discogs is not configured")
    try:
        release = await client.get_release(release_id)
    except DiscogsError as exc:
        raise HTTPException(status_code=502, detail="Could not load Discogs photos") from exc

    photos = []
    for image in release.get("images") or []:
        url = discogs_image_url(image.get("uri"))
        if url:
            photos.append({"url": url, "thumbnail": discogs_image_url(image.get("uri150")) or url})
    return photos


@router.put("/{release_id}/back", response_model=BackCoverResponse)
async def set_back_cover(
    release_id: int, payload: SleevePhotoInput, request: Request
) -> BackCoverResponse:
    """Picks the Discogs photo shown when the cover is flipped over, or clears it."""
    store = request.app.state.store
    if not store.get_release_by_id(release_id):
        raise HTTPException(status_code=404, detail=f"Release {release_id} not found")
    store.set_back_cover(release_id, payload.image_url)
    request.app.state.showcase_exporter.schedule_export()
    return BackCoverResponse(release_id=release_id, back_cover_image=payload.image_url)


@router.put("/{release_id}/gatefold", response_model=GatefoldResponse)
async def set_gatefold_interior(
    release_id: int, payload: SleevePhotoInput, request: Request
) -> GatefoldResponse:
    store = request.app.state.store
    if not store.get_release_by_id(release_id):
        raise HTTPException(status_code=404, detail=f"Release {release_id} not found")
    store.set_gatefold_interior(release_id, payload.image_url)
    request.app.state.showcase_exporter.schedule_export()
    return GatefoldResponse(release_id=release_id, gatefold_image=payload.image_url)


@router.put("/{release_id}/media-art", response_model=MediaArtStateResponse)
async def set_media_art_state(
    release_id: int, payload: MediaArtStateInput, request: Request
) -> MediaArtStateResponse:
    """Switches one release between its Discogs label, disc and shell photos and drawn art."""
    store = request.app.state.store
    if not store.get_release_by_id(release_id):
        raise HTTPException(status_code=404, detail=f"Release {release_id} not found")
    store.set_media_art_hidden(release_id, payload.hidden)
    request.app.state.showcase_exporter.schedule_export()
    urls, hidden = release_media_art_state(
        store, release_id, media_dir=request.app.state.media_art_service.media_dir
    )
    return MediaArtStateResponse(
        release_id=release_id,
        media_art=MediaArtInfo(**urls) if urls else None,
        media_art_hidden=hidden,
    )


@router.get("/{release_id}/media-art/{filename}")
async def get_media_art_image(release_id: int, filename: str, request: Request) -> FileResponse:
    path = request.app.state.media_art_service.file_path(release_id, filename)
    if path is None:
        raise HTTPException(status_code=404, detail="No such media photo")
    return FileResponse(
        str(path),
        media_type="image/jpeg",
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )


@router.get("/{release_id}/image")
async def get_cached_cover_image(
    release_id: int,
    request: Request,
    w: int | None = Query(default=None),
) -> FileResponse:
    if w is not None and w not in ALLOWED_THUMB_WIDTHS:
        raise HTTPException(status_code=400, detail="Unsupported width; allowed: 160, 512")
    service = request.app.state.cover_service
    found = service.get_cached_image_path(release_id, width=w)
    if not found:
        raise HTTPException(status_code=404, detail=f"No cached cover for release {release_id}")
    path, content_type = found
    return FileResponse(
        str(path),
        media_type=content_type,
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )


@router.get("/{release_id}/palette", response_model=CoverPaletteResponse)
async def get_cover_palette(release_id: int, request: Request) -> CoverPaletteResponse:
    store = request.app.state.store
    service = request.app.state.cover_service
    rel = store.get_release_by_id(release_id)
    if not rel:
        raise HTTPException(status_code=404, detail=f"Release {release_id} not found")
    palette = await service.get_or_extract_palette(rel)
    return CoverPaletteResponse(
        release_id=release_id,
        palette=CoverPaletteInfo(**palette) if palette else None,
    )


@router.get("/{release_id}/candidates", response_model=CoverCandidatesResponse)
async def get_cover_candidates(
    release_id: int,
    request: Request,
    q: str | None = Query(default=None, max_length=200),
) -> CoverCandidatesResponse:
    store = request.app.state.store
    service = request.app.state.cover_service
    rel = store.get_release_by_id(release_id)
    if not rel:
        raise HTTPException(status_code=404, detail=f"Release {release_id} not found")

    override = store.get_cover_override(release_id)
    purchase = store.get_purchase(release_id)
    discogs_cover = rel.get("cover_image") or rel.get("thumb") or None
    current_url, current_source = effective_cover_url(release_id, discogs_cover, override)
    audit = audit_release_cover(rel, override)
    query_used, candidates = await service.search_candidates(rel, query=q, purchase=purchase)

    return CoverCandidatesResponse(
        release_id=release_id,
        query_used=query_used,
        audit=CoverAuditInfo(**audit),
        current_source=current_source,
        current_cover_url=current_url,
        discogs_cover_url=discogs_cover,
        candidates=[CoverCandidate(**c) for c in candidates],
    )


@router.put("/{release_id}", response_model=CoverOverrideResponse)
async def apply_cover_override(
    release_id: int,
    payload: CoverApplyInput,
    request: Request,
) -> CoverOverrideResponse:
    store = request.app.state.store
    service = request.app.state.cover_service
    rel = store.get_release_by_id(release_id)
    if not rel:
        raise HTTPException(status_code=404, detail=f"Release {release_id} not found")

    try:
        override = await service.apply_cover(
            release_id,
            source=payload.source,
            source_url=payload.source_url,
        )
    except CoverError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except CoverFetchError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    cover_url, source = effective_cover_url(release_id, rel.get("cover_image"), override)
    audit = audit_release_cover(rel, override)
    request.app.state.showcase_exporter.schedule_export()
    return CoverOverrideResponse(
        release_id=release_id,
        source=source,
        cover_image=cover_url,
        source_url=override.get("source_url"),
        width=override.get("width"),
        height=override.get("height"),
        audit=CoverAuditInfo(**audit),
    )


@router.post("/{release_id}/upload", response_model=CoverOverrideResponse)
async def upload_cover_override(
    release_id: int,
    payload: CoverUploadInput,
    request: Request,
) -> CoverOverrideResponse:
    store = request.app.state.store
    service = request.app.state.cover_service
    rel = store.get_release_by_id(release_id)
    if not rel:
        raise HTTPException(status_code=404, detail=f"Release {release_id} not found")

    try:
        override = service.apply_cover_upload(
            release_id,
            image_data_url=payload.image_data_url,
            filename=payload.filename,
        )
    except CoverError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    cover_url, source = effective_cover_url(release_id, rel.get("cover_image"), override)
    audit = audit_release_cover(rel, override)
    request.app.state.showcase_exporter.schedule_export()
    return CoverOverrideResponse(
        release_id=release_id,
        source=source,
        cover_image=cover_url,
        source_url=override.get("source_url"),
        width=override.get("width"),
        height=override.get("height"),
        audit=CoverAuditInfo(**audit),
    )


@router.delete("/{release_id}", response_model=CoverOverrideResponse)
async def reset_cover_override(
    release_id: int,
    request: Request,
) -> CoverOverrideResponse:
    store = request.app.state.store
    service = request.app.state.cover_service
    rel = store.get_release_by_id(release_id)
    if not rel:
        raise HTTPException(status_code=404, detail=f"Release {release_id} not found")

    service.reset_cover(release_id)
    discogs_cover = rel.get("cover_image") or rel.get("thumb") or None
    audit = audit_release_cover(rel, None)
    request.app.state.showcase_exporter.schedule_export()
    return CoverOverrideResponse(
        release_id=release_id,
        source="discogs",
        cover_image=discogs_cover,
        source_url=discogs_cover,
        width=audit.get("discogs_width"),
        height=audit.get("discogs_height"),
        audit=CoverAuditInfo(**audit),
    )
