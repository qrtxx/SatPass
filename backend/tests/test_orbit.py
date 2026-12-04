import json
import math
from datetime import datetime, timezone
from pathlib import Path

import pytest

from app.schemas import Satellite
from app.services import orbit

SNAPSHOT = Path(__file__).resolve().parents[2] / "src" / "data" / "sample-gp.json"

HOUR = 3600


def bump(center, height):
    """Triangle-shaped fake pass: `height`° at `center` s, 0° at center ± height*10 s."""
    return lambda t: height - abs(t - center) / 10


@pytest.mark.parametrize("deg, expected", [(0, "N"), (45, "NE"), (56.25, "ENE"), (90, "E"), (227, "SW"), (350, "N"), (359.9, "N")])
def test_azimuth_to_compass(deg, expected):
    assert orbit.azimuth_to_compass(deg) == expected


def test_refine_crossing_is_accurate_to_one_second():
    assert abs(orbit.refine_crossing(bump(600, 30), 300, 360) - 300) <= 1
    assert abs(orbit.refine_crossing(bump(600, 30), 840, 900) - 900) <= 1


def test_one_pass():
    [p] = orbit.find_passes(bump(600, 30), 0, HOUR)
    assert abs(p["rise"] - 300) <= 1 and abs(p["set"] - 900) <= 1
    assert abs(p["peak"] - 600) <= 10 and p["peak_elevation"] > 29


def test_two_passes():
    passes = orbit.find_passes(lambda t: max(bump(600, 30)(t), bump(2400, 20)(t)), 0, HOUR)
    assert len(passes) == 2 and abs(passes[1]["rise"] - 2200) <= 1


def test_pass_already_in_progress():
    [p] = orbit.find_passes(bump(0, 30), 0, HOUR)
    assert p["rise"] == 0 and abs(p["set"] - 300) <= 1


def test_no_passes_and_min_elevation():
    assert orbit.find_passes(lambda t: -10, 0, HOUR) == []
    assert orbit.find_passes(bump(600, 5), 0, HOUR) == []
    assert len(orbit.find_passes(bump(600, 5), 0, HOUR, min_elevation=0)) == 1


def test_iss_over_almaty_matches_satellite_js():
    # Reference values from satellite.js 7.1 on the same snapshot.
    iss = next(s for s in json.loads(SNAPSHOT.read_text()) if s["NORAD_CAT_ID"] == 25544)
    rec = orbit.build_satrec(Satellite.model_validate(iss))
    look = orbit.observer_view(rec, 43.2389, 76.8897, 0.8)
    t0 = datetime(2026, 11, 5, tzinfo=timezone.utc).timestamp()
    passes = orbit.find_passes(lambda t: look(t)[1], t0, t0 + 24 * HOUR)
    assert len(passes) == 5
    first = passes[0]
    assert abs(first["rise"] - datetime(2026, 11, 5, 15, 59, 25, 781000, tzinfo=timezone.utc).timestamp()) < 0.5
    assert first["peak_elevation"] == pytest.approx(61.47, abs=0.01)
    assert look(first["rise"])[0] == pytest.approx(227.38, abs=0.01)
    lat, _, alt = orbit.subpoint(rec, t0)
    assert 370 < alt < 460 and abs(lat) <= 51.7


# --- Sun and visibility -----------------------------------------------------------------------------------


def ts(iso):
    return datetime.fromisoformat(iso.replace("Z", "+00:00")).timestamp()


def declination(p):
    return math.degrees(math.asin(p[2] / math.dist(p, (0, 0, 0))))


def test_sun_declination_at_solstice_and_equinox():
    assert abs(declination(orbit.sun_ecef(ts("2026-06-21T08:24:00Z"))) - 23.44) < 0.05
    assert abs(declination(orbit.sun_ecef(ts("2026-03-20T14:46:00Z")))) < 0.05


def test_sun_elevation_in_almaty():
    look = orbit.observer_look(43.24, 76.89, 0.8)
    assert abs(look(orbit.sun_ecef(ts("2026-06-21T06:54:00Z")))[1] - 70.2) < 0.5  # solar noon
    assert abs(look(orbit.sun_ecef(ts("2026-06-21T18:54:00Z")))[1] - -23.3) < 0.5  # solar midnight


def test_is_sunlit_cylinder():
    sun = (1.5e8, 0, 0)
    assert orbit.is_sunlit((7000, 0, 0), sun)
    assert not orbit.is_sunlit((-7000, 0, 0), sun)
    assert orbit.is_sunlit((-7000, 0, 6500), sun)  # behind Earth, but outside its shadow cylinder


def test_visible_needs_all_four_at_the_same_moment():
    assert orbit.pass_is_visible(0, 600, 10, lambda t: (40, True, -10, 800))
    assert not orbit.pass_is_visible(0, 600, 10, lambda t: (40, True, 5, 800))  # daylight
    assert not orbit.pass_is_visible(0, 600, 10, lambda t: (40, False, -10, 800))  # in Earth's shadow
    assert not orbit.pass_is_visible(0, 600, 10, lambda t: (40, True, -10, 130_000))  # MMS 1: too far to see
    assert orbit.pass_is_visible(0, 600, 10, lambda t: (40, True, -10, 3000))  # the limit itself still counts
    low_then_dark = lambda t: (5, True, -10, 800) if t < 300 else (40, False, -10, 800)  # noqa: E731
    assert not orbit.pass_is_visible(0, 600, 10, low_then_dark)  # sunlit only while too low
