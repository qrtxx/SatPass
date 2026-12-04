import hashlib
import json
from datetime import datetime, timezone
from typing import Annotated

from fastapi import APIRouter, Depends, Header, Path, Query, Response, status

from app.db import DbSession
from app.dependencies import require_admin
from app.schemas import (
    ErrorResponse,
    ImportRequest,
    ImportStatus,
    Position,
    Satellite,
    SatelliteCreate,
    SatelliteProblem,
    SatelliteUpdate,
    as_utc,
)
from app.services import catalog_import
from app.services import satellites as service
from app.services.celestrak import Fetcher, get_fetcher

router = APIRouter(prefix="/satellites", tags=["Satellites"])

NOT_FOUND = {404: {"model": ErrorResponse, "description": "Satellite not found"}}
# Reading the catalog is public; changing it (add, edit, delete, import) is for administrators.
ADMIN_ONLY = [Depends(require_admin)]
ADMIN_RESPONSES = {
    401: {"model": ErrorResponse, "description": "Not logged in"},
    403: {"model": ErrorResponse, "description": "Only administrators can change the catalog"},
}
RULE = {422: {"model": ErrorResponse, "description": "Validation or business-rule error"}}
NoradId = Annotated[int, Path(gt=0, description="NORAD catalog number, e.g. 25544 for the ISS")]


@router.get(
    "",
    response_model=list[Satellite],
    summary="List or search the catalog",
    description="The X-Total-Count response header holds the number of matches, for paging.",
)
def list_satellites(
    db: DbSession,
    response: Response,
    search: str | None = Query(None, min_length=1, max_length=60, description="Part of the name, or an exact NORAD ID"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    response.headers["X-Total-Count"] = str(service.count_satellites(db, search))
    return service.list_satellites(db, search, limit, offset)


# Declared before /{norad_id}: otherwise "elements" would be read as a NORAD ID (and rejected with 422).
@router.get(
    "/elements",
    summary="Every satellite's orbital elements, compact (for drawing all satellites on the globe)",
    description="`{\"fields\": [...], \"rows\": [[...], ...]}`: one array per satellite, in the order of `fields`. "
    "Gzip-compressed when the client accepts it. Has an `ETag`: sent back in `If-None-Match`, an unchanged "
    "catalog answers 304 with no body.",
    responses={
        200: {"content": {"application/json": {"example": {"fields": ["NORAD_CAT_ID", "OBJECT_NAME", "EPOCH", "…"], "rows": [[25544, "ISS (ZARYA)", "2026-11-04T21:15:15.204960Z", "…"]]}}}},
        304: {"description": "Not modified: the copy the client has is current"},
    },
)
def all_elements(db: DbSession, if_none_match: Annotated[str | None, Header(include_in_schema=False)] = None):
    # Plain json.dumps: FastAPI's encoder is slow for ~17,000 rows, and the data is already plain values.
    body = json.dumps(service.all_elements(db)).encode()
    # no-cache: the browser keeps its copy but asks each time. An unchanged catalog costs a 304 instead of ~1 MB
    # gzipped, and an admin's update shows up at once (a fixed max-age kept old data for up to an hour).
    etag = f'"{hashlib.sha256(body).hexdigest()[:32]}"'
    headers = {"Cache-Control": "no-cache", "ETag": etag}
    if if_none_match == etag:
        return Response(status_code=304, headers=headers)
    return Response(content=body, media_type="application/json", headers=headers)


@router.post(
    "",
    dependencies=ADMIN_ONLY,
    response_model=Satellite,
    status_code=status.HTTP_201_CREATED,
    summary="Add a satellite from its orbital elements",
    responses={409: {"model": ErrorResponse, "description": "NORAD ID already in the catalog"}, **RULE, **ADMIN_RESPONSES},
)
def create_satellite(db: DbSession, data: SatelliteCreate):
    return service.create_satellite(db, data)


@router.post(
    "/import",
    dependencies=ADMIN_ONLY,
    response_model=ImportStatus,
    status_code=status.HTTP_202_ACCEPTED,
    summary="Start downloading a CelesTrak group to add or refresh its satellites",
    description="Answers at once and downloads in the background (the 'active' group takes over a minute): follow it "
    "with GET /satellites/import. Adds new satellites and updates those with a newer EPOCH; invalid records are skipped. "
    "Each group can be imported once every 2 hours (CelesTrak's rule).",
    responses={
        409: {"model": ErrorResponse, "description": "Another import is still running"},
        429: {"model": ErrorResponse, "description": "This group was imported less than 2 hours ago (see Retry-After)"},
        **ADMIN_RESPONSES,
    },
)
def import_catalog(
    db: DbSession,
    data: ImportRequest,
    fetch: Annotated[Fetcher, Depends(get_fetcher)],
    run: Annotated[catalog_import.Runner, Depends(catalog_import.get_runner)],
):
    if data.records is not None:
        fetch = lambda group: data.records  # noqa: E731 -- the caller already downloaded them
    return catalog_import.start_import(db, data.group, fetch, run)


@router.get(
    "/import",
    dependencies=ADMIN_ONLY,
    response_model=ImportStatus | None,
    summary="The latest import: running, done (with its result) or failed (with the error, e.g. CelesTrak unreachable)",
    description="null if there was none since the server started.",
    responses=ADMIN_RESPONSES,
)
def import_status():
    return catalog_import.latest


@router.get(
    "/problems",
    dependencies=ADMIN_ONLY,
    response_model=list[SatelliteProblem],
    summary="Satellites with problems: rejected or unlocatable orbits, or orbit data too old",
    description="Pass predictions skip all of these; the globe leaves out those that can't be located. Updating the "
    "satellite's group from CelesTrak usually fixes old data; a decayed satellite can be removed.",
    responses=ADMIN_RESPONSES,
)
def satellite_problems(db: DbSession, at: datetime | None = Query(None, description="UTC time, defaults to now")):
    return service.find_problems(db, as_utc(at) if at else datetime.now(timezone.utc))


@router.get("/{norad_id}", response_model=Satellite, responses=NOT_FOUND)
def get_satellite(db: DbSession, norad_id: NoradId):
    return service.get_satellite(db, norad_id)


@router.patch(
    "/{norad_id}",
    dependencies=ADMIN_ONLY,
    response_model=Satellite,
    summary="Rename a satellite or load a newer element set",
    responses={**NOT_FOUND, 409: {"model": ErrorResponse, "description": "New EPOCH is not later than the current one"}, **RULE, **ADMIN_RESPONSES},
)
def update_satellite(db: DbSession, data: SatelliteUpdate, norad_id: NoradId):
    return service.update_satellite(db, norad_id, data)


@router.delete(
    "/{norad_id}",
    dependencies=ADMIN_ONLY,
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove a satellite (also removes it from every watchlist)",
    responses={**NOT_FOUND, **ADMIN_RESPONSES},
)
def delete_satellite(db: DbSession, norad_id: NoradId):
    service.delete_satellite(db, norad_id)


@router.get(
    "/{norad_id}/position",
    response_model=Position,
    summary="Where the satellite is above Earth",
    responses={**NOT_FOUND, **RULE},
)
def get_position(db: DbSession, norad_id: NoradId, at: datetime | None = Query(None, description="UTC time, defaults to now")):
    return service.get_position(db, norad_id, at)
