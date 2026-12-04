"""Satellite catalog: create, read, update, delete and live position, with the catalog's business rules."""

from datetime import datetime, timedelta, timezone

from sqlalchemy import func, or_, select, true
from sqlalchemy.orm import Session

from app.errors import Conflict, NotFound, RuleViolation
from app.models import SatelliteModel
from app.schemas import Position, Satellite, SatelliteCreate, SatelliteProblem, SatelliteUpdate, as_utc
from app.services import orbit

# Elements get less accurate with age: warn after 3 days, refuse to predict after 30.
STALE_AFTER_DAYS = 3
MAX_ORBIT_AGE_DAYS = 30
EPOCH_FUTURE_TOLERANCE = timedelta(days=1)


def orbit_age_days(sat: SatelliteModel, at: datetime) -> float:
    return abs((at - sat.EPOCH).total_seconds()) / 86400


def _search_filter(search: str | None):
    if not search:
        return true()
    match = SatelliteModel.OBJECT_NAME.icontains(search, autoescape=True)
    if search.isdigit() and len(search) <= 9:
        match = or_(match, SatelliteModel.NORAD_CAT_ID == int(search))
    return match


def list_satellites(db: Session, search: str | None, limit: int, offset: int) -> list[SatelliteModel]:
    query = select(SatelliteModel).where(_search_filter(search)).order_by(SatelliteModel.OBJECT_NAME).limit(limit).offset(offset)
    return list(db.scalars(query))


def count_satellites(db: Session, search: str | None) -> int:
    return db.scalar(select(func.count()).select_from(SatelliteModel).where(_search_filter(search)))


# What a browser needs to run SGP4 itself (satellite.js json2satrec), in this order.
ELEMENT_FIELDS = [
    "NORAD_CAT_ID", "OBJECT_NAME", "EPOCH", "MEAN_MOTION", "ECCENTRICITY", "INCLINATION", "RA_OF_ASC_NODE",
    "ARG_OF_PERICENTER", "MEAN_ANOMALY", "BSTAR", "MEAN_MOTION_DOT", "MEAN_MOTION_DDOT",
]  # fmt: skip


def all_elements(db: Session) -> dict:
    """Every satellite's orbital elements as rows of plain values (arrays, not objects, to keep ~17,000 small).
    Selects columns only, no ORM objects, so it stays fast."""
    columns = [getattr(SatelliteModel, f) for f in ELEMENT_FIELDS]
    epoch = ELEMENT_FIELDS.index("EPOCH")
    rows = []
    for row in db.execute(select(*columns).order_by(SatelliteModel.NORAD_CAT_ID)):
        row = list(row)
        row[epoch] = as_utc(row[epoch]).isoformat().replace("+00:00", "Z")
        rows.append(row)
    return {"fields": ELEMENT_FIELDS, "rows": rows}


# SGP4's error codes (python-sgp4 / satellite.js), in words.
SGP4_ERRORS = {
    1: "its eccentricity is out of range",
    2: "its mean motion has fallen below zero",
    3: "its eccentricity is out of range",
    4: "its orbit has collapsed",
    5: "its orbit is below the Earth's surface",
    6: "it has decayed (fallen out of orbit)",
}


def find_problems(db: Session, at: datetime) -> list[SatelliteProblem]:
    """Satellites with problems: SGP4 rejects their elements or can't place them at `at` (missing from the globe and
    passes), or their orbit data is too old for positions and passes. Oldest data first."""
    columns = [getattr(SatelliteModel, f) for f in ELEMENT_FIELDS]
    problems = []
    for sat in db.execute(select(*columns)):
        age = orbit_age_days(sat, at)
        rec = orbit.build_satrec(sat)
        found = None
        if rec.error:
            found = ("invalid_elements", f"SGP4 rejects its orbital elements: {SGP4_ERRORS.get(rec.error, f'error {rec.error}')}")
        elif orbit.ecef_position(rec, at.timestamp()) is None:
            err = rec.sgp4(*_julian(at))[0]
            found = ("cannot_locate", f"It can't be located: {SGP4_ERRORS.get(err, f'SGP4 error {err}')}")
        elif age > MAX_ORBIT_AGE_DAYS:
            found = ("orbit_data_too_old", f"Its orbit data is {age:.1f} days old (positions and passes stop after {MAX_ORBIT_AGE_DAYS})")
        if found:
            problems.append(SatelliteProblem(NORAD_CAT_ID=sat.NORAD_CAT_ID, OBJECT_NAME=sat.OBJECT_NAME, EPOCH=sat.EPOCH,
                                             orbit_age_days=round(age, 1), problem=found[0], detail=found[1]))  # fmt: skip
    return sorted(problems, key=lambda p: -p.orbit_age_days)


def _julian(at: datetime) -> tuple[float, float]:
    days, rem = divmod(at.timestamp(), 86400.0)
    return 2440587.5 + days, rem / 86400.0


def get_satellite(db: Session, norad_id: int) -> SatelliteModel:
    sat = db.get(SatelliteModel, norad_id)
    if sat is None:
        raise NotFound("satellite_not_found", f"No satellite with NORAD ID {norad_id}")
    return sat


def check_elements(sat: SatelliteCreate) -> None:
    if sat.EPOCH > datetime.now(timezone.utc) + EPOCH_FUTURE_TOLERANCE:
        raise RuleViolation("epoch_in_future", "EPOCH cannot be more than 1 day in the future")
    rec = orbit.build_satrec(sat)
    # Propagating to the epoch catches orbits SGP4 rejects, e.g. a perigee below Earth's surface.
    if rec.error or rec.sgp4(rec.jdsatepoch, rec.jdsatepochF)[0]:
        raise RuleViolation("invalid_orbit", "These orbital elements do not describe a valid Earth orbit")


def create_satellite(db: Session, data: SatelliteCreate) -> SatelliteModel:
    if db.get(SatelliteModel, data.NORAD_CAT_ID):
        raise Conflict("satellite_exists", f"Satellite {data.NORAD_CAT_ID} is already in the catalog")
    check_elements(data)
    sat = SatelliteModel(**data.model_dump())
    db.add(sat)
    db.commit()
    return sat


def update_satellite(db: Session, norad_id: int, patch: SatelliteUpdate) -> SatelliteModel:
    current = get_satellite(db, norad_id)
    changes = patch.model_dump(exclude_unset=True, exclude_none=True)
    if not changes:
        raise RuleViolation("empty_update", "Send at least one field to change")
    # Orbital elements only make sense as a set taken at one moment, so new elements need a new epoch.
    if changes.keys() - {"OBJECT_NAME", "EPOCH"} and "EPOCH" not in changes:
        raise RuleViolation("epoch_required", "Changing orbital elements requires a new EPOCH")
    if "EPOCH" in changes and changes["EPOCH"] <= current.EPOCH:
        raise Conflict("outdated_elements", f"New EPOCH must be later than the current one ({current.EPOCH.isoformat()})")
    # Check the merged element set before touching the row, so a rejected update leaves it unchanged.
    check_elements(Satellite.model_validate(current).model_copy(update=changes))
    for field, value in changes.items():
        setattr(current, field, value)
    db.commit()
    return current


def delete_satellite(db: Session, norad_id: int) -> None:
    # Watchlist entries for it are removed by ON DELETE CASCADE, so no observer watches a missing satellite.
    db.delete(get_satellite(db, norad_id))
    db.commit()


def get_position(db: Session, norad_id: int, at: datetime | None) -> Position:
    sat = get_satellite(db, norad_id)
    at = as_utc(at) if at else datetime.now(timezone.utc)
    age = orbit_age_days(sat, at)
    if age > MAX_ORBIT_AGE_DAYS:
        raise RuleViolation("orbit_data_too_old", f"Orbit data is {age:.0f} days from the requested time (limit {MAX_ORBIT_AGE_DAYS})")
    point = orbit.subpoint(orbit.build_satrec(sat), at.timestamp())
    if point is None:
        raise RuleViolation("propagation_failed", f"{sat.OBJECT_NAME} cannot be located at {at.isoformat()} (it may have decayed)")
    lat, lon, alt = point
    return Position(norad_id=norad_id, time=at, latitude=round(lat, 4), longitude=round(lon, 4), altitude_km=round(alt, 1), orbit_age_days=round(age, 2))
