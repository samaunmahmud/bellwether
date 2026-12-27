"""Holds both staggers engines to the same answers, and to a reference written separately.

The fixture is produced by the TypeScript engine
(`npm run fixtures:staggers --workspace=@bellwether/risk-engine`) over 200 seeded
fortnights. Two things are checked here:

1. The Python port returns the same level, score and wording as the TypeScript engine.
   This catches a module ported wrongly, but not a rule that is wrong in both.
2. A reference below recomputes the level a different way: it indexes the weather by date
   and walks the 14 named dates of each window, rather than filtering a list by day offset.
   That is the part of the rule easiest to get wrong by one day, so it is worth a second
   implementation. It does not check the thresholds themselves, which are our own reading
   of the sources and still marked TODO(verify source).
"""

import json
from pathlib import Path
from typing import Any

import pytest

from bellwether_risk import DailyWeather, GroupContext, add_days, assess_staggers
from bellwether_risk.staggers import (
    FLUSH_GROWTH_FRACTION,
    FLUSH_MIN_DAYS,
    FLUSH_RAIN_MM,
    FLUSH_WINDOW_DAYS,
    SWARD_LAG_DAYS,
    GRASS_GROWTH_C,
    GRAZING_COLD_C,
    GRAZING_FACTORS_FOR_SUPPRESSION,
    GRAZING_WET_MM,
    GRAZING_WINDY_MS,
    staggers_history_range,
)

FIXTURE = Path(__file__).parent / "fixtures" / "staggers.json"


def _day(raw: dict[str, Any]) -> DailyWeather:
    return DailyWeather(
        date=raw["date"],
        temp_mean_c=raw["tempMeanC"],
        temp_max_c=raw["tempMaxC"],
        temp_min_c=raw["tempMinC"],
        humidity_mean_pct=raw["humidityMeanPct"],
        precipitation_mm=raw["precipitationMm"],
        wind_speed_mean_ms=raw.get("windSpeedMeanMs"),
        soil_temp_mean_c=raw.get("soilTempMeanC"),
    )


def _cases() -> list[dict[str, Any]]:
    return json.loads(FIXTURE.read_text())["cases"]


def reference_level(date: str, by_date: dict[str, DailyWeather]) -> str:
    """The level worked out a second way: look up each of the window's 14 named dates."""
    reach = [add_days(date, -offset) for offset in range(FLUSH_WINDOW_DAYS + SWARD_LAG_DAYS)]
    seen = [by_date[d] for d in reach if d in by_date][:FLUSH_WINDOW_DAYS]

    growing = 0
    rain = 0.0
    for d in seen:
        temp = d.temp_mean_c if d.soil_temp_mean_c is None else d.soil_temp_mean_c
        if temp >= GRASS_GROWTH_C:
            growing += 1
        rain += d.precipitation_mm if d.precipitation_mm > 0 else 0.0
    flush = (
        len(seen) >= FLUSH_MIN_DAYS
        and growing >= FLUSH_GROWTH_FRACTION * len(seen)
        and rain >= FLUSH_RAIN_MM
    )

    today = by_date[date]
    wind = today.wind_speed_mean_ms
    factors = sum(
        (
            today.temp_mean_c < GRAZING_COLD_C,
            today.precipitation_mm >= GRAZING_WET_MM,
            wind is not None and wind >= GRAZING_WINDY_MS,
        )
    )
    suppressed = factors >= GRAZING_FACTORS_FOR_SUPPRESSION

    if flush and suppressed:
        return "HIGH"
    return "MEDIUM" if flush or suppressed else "LOW"


def test_the_fixture_covers_every_level() -> None:
    levels = {r["level"] for case in _cases() for r in case["risks"]}
    assert levels == {"LOW", "MEDIUM", "HIGH"}


@pytest.mark.parametrize("index", range(200))
def test_python_matches_typescript(index: int) -> None:
    case = _cases()[index]
    group = GroupContext(
        species="cattle",
        livestock_class=case["group"]["livestockClass"],
        housed=case["group"]["housed"],
    )
    risks = assess_staggers(
        [_day(d) for d in case["days"]],
        group,
        [_day(d) for d in case["history"]],
    )
    assert [(r.date, r.level, r.score, r.reason) for r in risks] == [
        (r["date"], r["level"], r["score"], r["reason"]) for r in case["risks"]
    ]

    expected_range = staggers_history_range(case["firstForecastDay"])
    assert (expected_range.start, expected_range.end) == (
        case["historyRange"]["start"],
        case["historyRange"]["end"],
    )


@pytest.mark.parametrize("index", range(200))
def test_reference_agrees_on_every_day(index: int) -> None:
    case = _cases()[index]
    by_date = {d["date"]: _day(d) for d in [*case["history"], *case["days"]]}
    for risk in case["risks"]:
        assert reference_level(risk["date"], by_date) == risk["level"], risk["date"]
