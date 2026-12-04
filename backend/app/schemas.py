"""Pydantic models for requests and responses."""

from datetime import datetime, timezone
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, computed_field


def as_utc(value: datetime) -> datetime:
    # CelesTrak epochs have no time zone but are UTC.
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


UtcDatetime = Annotated[datetime, AfterValidator(as_utc)]
SatName = Annotated[str, Field(min_length=1, max_length=60)]
Angle = Annotated[float, Field(ge=0, lt=360)]
MeanMotion = Annotated[float, Field(gt=0, le=20, description="Revolutions per day")]
Eccentricity = Annotated[float, Field(ge=0, lt=1)]
Inclination = Annotated[float, Field(ge=0, le=180)]

ISS_EXAMPLE = {
    "OBJECT_NAME": "ISS (ZARYA)",
    "NORAD_CAT_ID": 25544,
    "EPOCH": "2026-11-04T21:15:15.204960",
    "MEAN_MOTION": 15.49180468,
    "ECCENTRICITY": 0.00072122,
    "INCLINATION": 51.6327,
    "RA_OF_ASC_NODE": 323.8448,
    "ARG_OF_PERICENTER": 348.649,
    "MEAN_ANOMALY": 11.4335,
    "BSTAR": 0.00010456704,
    "MEAN_MOTION_DOT": 0.00005352,
    "MEAN_MOTION_DDOT": 0,
}


class ErrorResponse(BaseModel):
    detail: str
    code: str


# --- Satellites -------------------------------------------------------------


class SatelliteCreate(BaseModel):
    """Orbital elements in CelesTrak's OMM JSON format, so a CelesTrak record can be pasted as is."""

    model_config = ConfigDict(extra="ignore", str_strip_whitespace=True, json_schema_extra={"example": ISS_EXAMPLE})

    OBJECT_NAME: SatName
    NORAD_CAT_ID: int = Field(gt=0, lt=1_000_000_000)
    EPOCH: UtcDatetime
    MEAN_MOTION: MeanMotion
    ECCENTRICITY: Eccentricity
    INCLINATION: Inclination
    RA_OF_ASC_NODE: Angle
    ARG_OF_PERICENTER: Angle
    MEAN_ANOMALY: Angle
    BSTAR: float = 0
    MEAN_MOTION_DOT: float = 0
    MEAN_MOTION_DDOT: float = 0


class SatelliteUpdate(BaseModel):
    """Rename a satellite, or replace its orbital elements with a newer set (a new EPOCH is required)."""

    model_config = ConfigDict(
        extra="forbid",
        str_strip_whitespace=True,
        json_schema_extra={"example": {"EPOCH": "2026-11-05T09:30:00", "MEAN_ANOMALY": 120.5}},
    )

    OBJECT_NAME: SatName | None = None
    EPOCH: UtcDatetime | None = None
    MEAN_MOTION: MeanMotion | None = None
    ECCENTRICITY: Eccentricity | None = None
    INCLINATION: Inclination | None = None
    RA_OF_ASC_NODE: Angle | None = None
    ARG_OF_PERICENTER: Angle | None = None
    MEAN_ANOMALY: Angle | None = None
    BSTAR: float | None = None
    MEAN_MOTION_DOT: float | None = None
    MEAN_MOTION_DDOT: float | None = None


class Satellite(SatelliteCreate):
    model_config = ConfigDict(from_attributes=True)

    @computed_field
    @property
    def period_minutes(self) -> float:
        return round(1440 / self.MEAN_MOTION, 2)


class Position(BaseModel):
    norad_id: int
    time: datetime
    latitude: float
    longitude: float
    altitude_km: float
    orbit_age_days: float


class SatelliteProblem(BaseModel):
    NORAD_CAT_ID: int
    OBJECT_NAME: str
    EPOCH: datetime
    orbit_age_days: float
    problem: Literal["invalid_elements", "cannot_locate", "orbit_data_too_old"]
    detail: str = Field(description="What's wrong, in words, e.g. 'it has decayed'")


# --- Observers & watchlist ----------------------------------------------------


class ObserverCreate(BaseModel):
    model_config = ConfigDict(
        str_strip_whitespace=True,
        json_schema_extra={"example": {"name": "Astana", "latitude": 51.1694, "longitude": 71.4491, "elevation_m": 347}},
    )

    name: str = Field(min_length=1, max_length=80)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    elevation_m: float = Field(0, ge=-500, le=9000, description="Height above sea level")
    min_elevation_deg: float = Field(10, ge=0, le=90, description="Default lowest peak height for passes")


class ObserverUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, json_schema_extra={"example": {"min_elevation_deg": 20}})

    name: str | None = Field(None, min_length=1, max_length=80)
    latitude: float | None = Field(None, ge=-90, le=90)
    longitude: float | None = Field(None, ge=-180, le=180)
    elevation_m: float | None = Field(None, ge=-500, le=9000)
    min_elevation_deg: float | None = Field(None, ge=0, le=90)


class Observer(ObserverCreate):
    model_config = ConfigDict(from_attributes=True)

    id: int
    owner_id: int = Field(description="The user this location belongs to")
    watchlist: list[int] = Field(default_factory=list, description="NORAD IDs of watched satellites")


class WatchlistAdd(BaseModel):
    norad_id: int = Field(gt=0, examples=[48274])


# --- Passes -------------------------------------------------------------------


class PassPoint(BaseModel):
    time: datetime
    azimuth_deg: float
    compass: str


class PeakPoint(PassPoint):
    elevation_deg: float


class SatellitePass(BaseModel):
    norad_id: int
    name: str
    rise: PassPoint
    peak: PeakPoint
    set: PassPoint
    duration_seconds: int
    visible: bool = Field(description="Naked-eye visible: sunlit satellite within 3,000 km, dark sky, above the minimum height at the same moment")


class PassReport(BaseModel):
    observer_id: int
    start: datetime
    end: datetime
    min_elevation_deg: float
    passes: list[SatellitePass]
    warnings: list[str]


# --- Catalog import -------------------------------------------------------------

CelestrakGroup = Literal["active", "stations", "visual", "weather", "science", "gps-ops", "galileo", "starlink"]


class ImportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", json_schema_extra={"example": {"group": "stations"}})

    group: CelestrakGroup = Field(description="CelesTrak group: 'active' is every working satellite (~17k, takes about a minute)")
    records: list[dict] | None = Field(
        None,
        max_length=50_000,
        description="The group as CelesTrak's JSON gives it, downloaded by the caller (the hosted server can't reach "
        "CelesTrak: its firewall drops the shared cloud address). Each record is checked like POST /satellites. "
        "Omit it and the server downloads the group itself.",
    )


class SkippedRecord(BaseModel):
    norad_id: int | None
    reason: str


class ImportResult(BaseModel):
    group: str
    fetched_at: datetime
    received: int = Field(description="Records CelesTrak sent (duplicates included)")
    added: int
    updated: int = Field(description="Existing satellites that got a newer element set")
    unchanged: int = Field(description="Existing satellites whose stored element set is as new or newer")
    skipped: int = Field(description="Records rejected by validation")
    skipped_examples: list[SkippedRecord] = Field(description="Up to 10 rejected records and why")


class ImportStatus(BaseModel):
    group: str
    state: Literal["running", "done", "failed"]
    started_at: datetime
    finished_at: datetime | None = None
    result: ImportResult | None = Field(None, description="Set when the state is 'done'")
    error: ErrorResponse | None = Field(None, description="Set when the state is 'failed'")


# --- Accounts -------------------------------------------------------------------

Username = Annotated[str, Field(min_length=3, max_length=32, pattern=r"^[A-Za-z0-9_.-]+$")]
Email = Annotated[str, Field(min_length=1, max_length=254)]  # deliberately no format check
Password = Annotated[str, Field(min_length=8, max_length=128)]  # not stripped: spaces are part of the password


class UserCreate(BaseModel):
    # extra="forbid" so a client can't choose its own role.
    model_config = ConfigDict(
        extra="forbid",
        json_schema_extra={"example": {"username": "alice", "email": "alice@example.com", "password": "correct horse battery"}},
    )

    username: Username
    email: Email
    password: Password


class LoginRequest(BaseModel):
    # Plain strings: a wrong value is just bad credentials (401), not a validation error.
    model_config = ConfigDict(json_schema_extra={"example": {"login": "alice", "password": "correct horse battery"}})

    login: str = Field(description="Username or email")
    password: str


class User(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    username: str
    email: str
    role: Literal["user", "admin"]
    created_at: datetime


class EmailChange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: Email
    password: str = Field(description="Your current password, re-typed to confirm")


class PasswordChange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    current_password: str
    new_password: Password


class AccountDelete(BaseModel):
    model_config = ConfigDict(extra="forbid")

    password: str = Field(description="Your current password, re-typed to confirm")


class Token(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int = Field(description="Seconds until the token expires")


# --- Places (GeoNames) -----------------------------------------------------------


class Place(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int = Field(description="GeoNames id")
    name: str = Field(description="Local spelling")
    ascii_name: str = Field(description="Latin spelling")
    country_code: str
    region: str | None
    latitude: float
    longitude: float
    elevation_m: int | None = Field(description="Height above sea level, if GeoNames knows it")
    population: int = Field(description="0 when unknown")


class NearestPlace(Place):
    distance_km: float


# --- Admin -----------------------------------------------------------------------


class AdminUser(User):
    deleted_at: datetime | None = Field(description="Set when the account was deleted (soft delete)")
    location_count: int


class AdminUserDetail(User):
    deleted_at: datetime | None
    location_count: int = Field(description="How many locations the user has; admins never see the locations themselves")


class RoleUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", json_schema_extra={"example": {"role": "admin", "password": "your own password"}})

    role: Literal["user", "admin"]
    password: str = Field(description="The acting admin's own password, re-typed to confirm the change")


class ImportSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    group_name: str
    fetched_at: datetime
    added: int
    updated: int


class AdminStats(BaseModel):
    users: int = Field(description="Active accounts")
    admins: int = Field(description="Active admins")
    deleted_users: int
    satellites: int
    places: int
    imports: list[ImportSummary] = Field(description="Last import of each CelesTrak group")
