import pytest

from bellwether_risk import (
    LEVEL_SCORE,
    GroupContext,
    assess_nematodirus,
    hatch_level,
    in_hatch_season,
    nematodirus_applies,
)
from helpers import day

LAMBS_AT_GRASS = GroupContext(species="sheep", lambs_at_grass_this_spring=True)


@pytest.mark.parametrize(
    ("temp", "expected"),
    [(7.9, "LOW"), (8, "MEDIUM"), (9.9, "MEDIUM"), (10, "HIGH"), (10.1, "HIGH")],
)
def test_hatch_bands(temp: float, expected: str) -> None:
    assert hatch_level(temp) == expected


@pytest.mark.parametrize(
    ("date", "expected"),
    [("2026-02-28", False), ("2026-03-01", True), ("2026-06-30", True), ("2026-07-01", False)],
)
def test_hatch_season(date: str, expected: bool) -> None:
    assert in_hatch_season(date) is expected


def test_low_outside_season() -> None:
    [r] = assess_nematodirus([day(date="2026-08-01", soil_temp_mean_c=15)], LAMBS_AT_GRASS)
    assert (r.level, r.score, r.reason) == (
        "LOW",
        LEVEL_SCORE["LOW"],
        "Outside the spring hatch period (March–June)",
    )


@pytest.mark.parametrize(
    ("soil", "level", "reason"),
    [
        (6.04, "LOW", "Soil 6.0°C: too cold for a mass hatch"),
        (8.6, "MEDIUM", "Soil 8.6°C: warming towards the 10°C hatch trigger"),
        (10.4, "HIGH", "Soil 10.4°C, at or above the 10°C hatch trigger: mass hatch likely"),
    ],
)
def test_levels_and_reasons(soil: float, level: str, reason: str) -> None:
    [r] = assess_nematodirus([day(date="2026-04-01", soil_temp_mean_c=soil)], LAMBS_AT_GRASS)
    assert (r.level, r.reason) == (level, reason)


def test_stays_high_after_a_hatch_for_14_days() -> None:
    days = [
        day(date=f"2026-04-{i + 1:02d}", soil_temp_mean_c=11 if i == 0 else 7) for i in range(16)
    ]
    results = assess_nematodirus(days, LAMBS_AT_GRASS)
    assert results[1].reason == (
        "Soil 7.0°C, but a hatch was likely from 2026-04-01: larvae may still be on pasture"
    )
    assert results[1].score >= LEVEL_SCORE["HIGH"]
    assert results[14].level == "HIGH"
    assert results[15].level == "LOW"


def test_air_fallback_and_housed_note() -> None:
    [air] = assess_nematodirus([day(date="2026-04-01", temp_mean_c=9)])
    assert air.reason == "Air 9.0°C (no soil reading): warming towards the 10°C hatch trigger"
    housed = GroupContext(species="sheep", lambs_at_grass_this_spring=True, housed=True)
    [r] = assess_nematodirus([day(date="2026-04-01", soil_temp_mean_c=11)], housed)
    assert r.reason.endswith("(housed: lambs indoors aren't grazing)")


def test_scores() -> None:
    def score(t: float) -> int:
        return assess_nematodirus([day(date="2026-04-01", soil_temp_mean_c=t)])[0].score

    assert (score(4), score(8.5), score(14)) == (0, 50, 100)


def test_applies() -> None:
    spring = [day(date="2026-04-01"), day(date="2026-04-14")]
    autumn = [day(date="2026-09-01")]
    assert nematodirus_applies(LAMBS_AT_GRASS, spring)
    assert nematodirus_applies(GroupContext(species="sheep", livestock_class="LAMBS"), spring)
    assert not nematodirus_applies(LAMBS_AT_GRASS, autumn)
    assert not nematodirus_applies(GroupContext(species="sheep"), spring)
    assert not nematodirus_applies(GroupContext(species="cattle", livestock_class="LAMBS"), spring)
    assert not nematodirus_applies(None, spring)
