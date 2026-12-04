"""Orbit math: SGP4 propagation, observer geometry and pass search.

Pure functions with no FastAPI or store imports, so they can be tested on their own.
Times are Unix timestamps in seconds, angles are degrees.
"""

import math
from collections.abc import Callable
from datetime import datetime, timezone

from sgp4.api import WGS72, Satrec

_EPOCH0 = datetime(1949, 12, 31, tzinfo=timezone.utc)  # SGP4 counts epoch days from here
_XPDOTP = 1440 / (2 * math.pi)  # rev/day -> rad/min
WGS84_A = 6378.137  # km
WGS84_E2 = (1 / 298.257223563) * (2 - 1 / 298.257223563)
EARTH_RADIUS_KM = 6371.0  # mean radius, for the shadow cylinder
COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]
STEP_S = 60
PEAK_STEP_S = 10

LookFn = Callable[[float], tuple[float, float] | None]


def build_satrec(sat) -> Satrec:
    """`sat` is anything with the OMM attributes of schemas.Satellite."""
    rec = Satrec()
    rec.sgp4init(
        WGS72,
        "i",
        0,  # satnum is only a label; real catalog numbers no longer fit its 5-digit field
        (sat.EPOCH - _EPOCH0).total_seconds() / 86400,
        sat.BSTAR,
        sat.MEAN_MOTION_DOT / (_XPDOTP * 1440),
        sat.MEAN_MOTION_DDOT / (_XPDOTP * 1440 * 1440),
        sat.ECCENTRICITY,
        math.radians(sat.ARG_OF_PERICENTER),
        math.radians(sat.INCLINATION),
        math.radians(sat.MEAN_ANOMALY),
        sat.MEAN_MOTION / _XPDOTP,
        math.radians(sat.RA_OF_ASC_NODE),
    )
    return rec


def gmst(jd: float) -> float:
    """Greenwich mean sidereal time in radians (IAU 1982, same as satellite.js gstime)."""
    t = (jd - 2451545.0) / 36525.0
    sec = -6.2e-6 * t**3 + 0.093104 * t**2 + (876600 * 3600 + 8640184.812866) * t + 67310.54841
    return math.radians(sec / 240.0) % (2 * math.pi)


def ecef_position(rec: Satrec, ts: float) -> tuple[float, float, float] | None:
    """Earth-fixed position in km, or None when SGP4 fails (e.g. the satellite has decayed)."""
    days, rem = divmod(ts, 86400.0)
    jd, fr = 2440587.5 + days, rem / 86400.0
    err, r, _ = rec.sgp4(jd, fr)
    if err:
        return None
    theta = gmst(jd + fr)
    c, s = math.cos(theta), math.sin(theta)
    return (c * r[0] + s * r[1], -s * r[0] + c * r[1], r[2])


def subpoint(rec: Satrec, ts: float) -> tuple[float, float, float] | None:
    """(latitude, longitude, altitude_km) of the point directly below the satellite."""
    p = ecef_position(rec, ts)
    if p is None:
        return None
    x, y, z = p
    r = math.hypot(x, y)
    lat = math.atan2(z, r)
    for _ in range(20):
        c = 1 / math.sqrt(1 - WGS84_E2 * math.sin(lat) ** 2)
        new_lat = math.atan2(z + WGS84_A * c * WGS84_E2 * math.sin(lat), r)
        if abs(new_lat - lat) < 1e-12:
            break
        lat = new_lat
    altitude = r / math.cos(lat) - WGS84_A * c
    return math.degrees(lat), math.degrees(math.atan2(y, x)), altitude


def observer_ecef(lat: float, lon: float, height_km: float) -> tuple[float, float, float]:
    """The observer's Earth-fixed position in km (WGS84)."""
    la, lo = math.radians(lat), math.radians(lon)
    n = WGS84_A / math.sqrt(1 - WGS84_E2 * math.sin(la) ** 2)
    return (n + height_km) * math.cos(la) * math.cos(lo), (n + height_km) * math.cos(la) * math.sin(lo), (n * (1 - WGS84_E2) + height_km) * math.sin(la)


def observer_look(lat: float, lon: float, height_km: float) -> Callable[[tuple[float, float, float]], tuple[float, float]]:
    """Returns look(point) -> (azimuth, elevation) of any Earth-fixed point (a satellite, the Sun) seen from the observer."""
    la, lo = math.radians(lat), math.radians(lon)
    sin_la, cos_la, sin_lo, cos_lo = math.sin(la), math.cos(la), math.sin(lo), math.cos(lo)
    ox, oy, oz = observer_ecef(lat, lon, height_km)

    def look(p: tuple[float, float, float]) -> tuple[float, float]:
        rx, ry, rz = p[0] - ox, p[1] - oy, p[2] - oz
        south = sin_la * cos_lo * rx + sin_la * sin_lo * ry - cos_la * rz
        east = -sin_lo * rx + cos_lo * ry
        up = cos_la * cos_lo * rx + cos_la * sin_lo * ry + sin_la * rz
        elevation = math.degrees(math.asin(up / math.sqrt(rx * rx + ry * ry + rz * rz)))
        azimuth = math.degrees(math.atan2(-east, south) + math.pi) % 360
        return azimuth, elevation

    return look


def observer_view(rec: Satrec, lat: float, lon: float, height_km: float) -> LookFn:
    """Returns look(ts) -> (azimuth, elevation) of the satellite seen from the observer, or None."""
    look_at = observer_look(lat, lon, height_km)

    def look(ts: float) -> tuple[float, float] | None:
        p = ecef_position(rec, ts)
        return None if p is None else look_at(p)

    return look


# --- Sun and naked-eye visibility -------------------------------------------------------------------------

SUN_LIMIT_DEG = -6.0  # civil twilight: the sky is dark enough below this
# Further away than this a satellite is too faint to see, however sunlit: the elements don't say how big or bright
# it is, but the ISS is within 1,400 km even low in the sky, while GPS, geostationary and MMS satellites (20,000 to
# 170,000 km) are around magnitude 10 to 16, far past the naked eye's 6.
MAX_VISIBLE_KM = 3000.0
AU_KM = 149_597_870.7


def sun_ecef(ts: float) -> tuple[float, float, float]:
    """The Sun's Earth-fixed position in km. Low-precision Astronomical Almanac formulas (about 0.01°)."""
    jd = 2440587.5 + ts / 86400.0
    n = jd - 2451545.0
    g = math.radians(357.528 + 0.9856003 * n)
    lam = math.radians(280.460 + 0.9856474 * n + 1.915 * math.sin(g) + 0.020 * math.sin(2 * g))
    eps = math.radians(23.439 - 0.0000004 * n)
    r = (1.00014 - 0.01671 * math.cos(g) - 0.00014 * math.cos(2 * g)) * AU_KM
    x, y, z = r * math.cos(lam), r * math.cos(eps) * math.sin(lam), r * math.sin(eps) * math.sin(lam)
    theta = gmst(jd)  # the same Earth rotation as ecef_position
    c, s = math.cos(theta), math.sin(theta)
    return (c * x + s * y, -s * x + c * y, z)


def is_sunlit(sat: tuple[float, float, float], sun: tuple[float, float, float]) -> bool:
    """Cylindrical shadow model: in shadow only behind Earth and within Earth's radius of the Earth–Sun line."""
    length = math.dist(sun, (0, 0, 0))
    s = (sun[0] / length, sun[1] / length, sun[2] / length)
    along = sat[0] * s[0] + sat[1] * s[1] + sat[2] * s[2]
    if along > 0:
        return True
    return math.dist(sat, (along * s[0], along * s[1], along * s[2])) > EARTH_RADIUS_KM


def pass_is_visible(rise: float, set_: float, min_elevation: float, sample: Callable[[float], tuple[float, bool, float, float]]) -> bool:
    """Visible if at one moment the satellite is high enough, sunlit, near enough, and the observer's sky is dark.
    sample(ts) -> (satellite elevation, sunlit, sun elevation, distance in km), checked every PEAK_STEP_S seconds."""
    t = rise
    while t <= set_:
        elevation, sunlit, sun_elevation, distance = sample(t)
        if elevation >= min_elevation and sunlit and sun_elevation < SUN_LIMIT_DEG and distance <= MAX_VISIBLE_KM:
            return True
        t += PEAK_STEP_S
    return False


def azimuth_to_compass(deg: float) -> str:
    # int(x + 0.5) rounds halves up; Python's round() would round them to even.
    return COMPASS[int(deg % 360 / 22.5 + 0.5) % 16]


def refine_crossing(elevation_at: Callable[[float], float], a: float, b: float) -> float:
    """Bisects [a, b], where one end is above the horizon and the other is not, down to 1 s."""
    up_at_a = elevation_at(a) > 0
    while b - a > 1:
        mid = (a + b) / 2
        if (elevation_at(mid) > 0) == up_at_a:
            a = mid
        else:
            b = mid
    return (a + b) / 2


def _find_peak(elevation_at: Callable[[float], float], rise: float, set_: float) -> tuple[float, float]:
    best_t, best_el = rise, -90.0
    t = rise
    while t <= set_:
        el = elevation_at(t)
        if el > best_el:
            best_t, best_el = t, el
        t += PEAK_STEP_S
    return best_t, best_el


def find_passes(elevation_at: Callable[[float], float], start: float, end: float, min_elevation: float = 10) -> list[dict]:
    """Scans [start, end] in 60 s steps. Each pass is {rise, set, peak, peak_elevation}.

    shortcut: a pass still in progress at `end` is dropped, and one shorter than 60 s can be missed.
    """
    passes = []
    rise = start if elevation_at(start) > 0 else None
    t = start + STEP_S
    while t <= end:
        up = elevation_at(t) > 0
        if up and rise is None:
            rise = refine_crossing(elevation_at, t - STEP_S, t)
        elif not up and rise is not None:
            set_ = refine_crossing(elevation_at, t - STEP_S, t)
            peak, peak_el = _find_peak(elevation_at, rise, set_)
            if peak_el >= min_elevation:
                passes.append({"rise": rise, "set": set_, "peak": peak, "peak_elevation": peak_el})
            rise = None
        t += STEP_S
    return passes
