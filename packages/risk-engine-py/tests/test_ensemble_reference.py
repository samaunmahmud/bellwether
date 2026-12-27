"""Independent check of the TypeScript engine's ensemble statistics.

The TypeScript engine (packages/risk-engine/src/ensemble.ts) counts members with hand-written
loops. This file recomputes the same quantities from the same fixture a different way: the
Python port of the tick module assesses each member, then numpy does the counting with
bincount and cumulative sums. Nothing here imports the TypeScript result before comparing,
so an arithmetic slip on either side shows up as a mismatch rather than agreeing with itself.

Run `npx vitest run test/ensembleReference.export.test.ts` in packages/risk-engine first to
refresh ensemble-stats.json, or let the `ensemble-reference` CI job do it.
"""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import pytest

from bellwether_risk import DailyWeather, assess_tick

LEVELS = ["LOW", "MEDIUM", "HIGH"]
LEVEL_SCORE = {"LOW": 15, "MEDIUM": 50, "HIGH": 85}
STRONG_AGREEMENT = 0.7

FIXTURES = Path(__file__).resolve().parents[2] / "risk-engine" / "test" / "fixtures"


def _load(name: str) -> dict:
    path = FIXTURES / name
    if not path.exists():  # pragma: no cover - guard for a partial checkout
        pytest.skip(f"{path} is missing; run the TypeScript exporter first")
    return json.loads(path.read_text())


@pytest.fixture(scope="module")
def members() -> list[dict]:
    return _load("ensemble-members.json")["members"]


@pytest.fixture(scope="module")
def ts_stats() -> dict:
    return _load("ensemble-stats.json")


def _as_weather(day: dict) -> DailyWeather:
    return DailyWeather(
        date=day["date"],
        temp_mean_c=day["tempMeanC"],
        temp_max_c=day["tempMaxC"],
        temp_min_c=day["tempMinC"],
        humidity_mean_pct=day["humidityMeanPct"],
        precipitation_mm=day["precipitationMm"],
    )


def _levels_by_date(members: list[dict]) -> dict[str, np.ndarray]:
    """Each date mapped to the level index every member gave it (0 LOW, 1 MEDIUM, 2 HIGH)."""
    by_date: dict[str, list[int]] = {}
    for member in members:
        days = [_as_weather(day) for day in member["days"]]
        for risk in assess_tick(days):
            by_date.setdefault(risk.date, []).append(LEVELS.index(risk.level))
    return {date: np.array(levels, dtype=np.int64) for date, levels in sorted(by_date.items())}


def test_fixture_covers_every_member(members: list[dict]) -> None:
    assert len(members) == 31
    assert sorted(m["memberId"] for m in members) == list(range(31))


def test_dates_and_member_counts_match(members: list[dict], ts_stats: dict) -> None:
    by_date = _levels_by_date(members)

    assert [day["date"] for day in ts_stats["days"]] == list(by_date)
    for day in ts_stats["days"]:
        assert day["confidence"]["memberCount"] == by_date[day["date"]].size


def test_probabilities_match(members: list[dict], ts_stats: dict) -> None:
    by_date = _levels_by_date(members)

    for day in ts_stats["days"]:
        levels = by_date[day["date"]]
        counts = np.bincount(levels, minlength=3)
        expected = counts / levels.size

        got = [day["confidence"]["probability"][name] for name in LEVELS]
        assert got == pytest.approx(expected.tolist(), abs=1e-12)
        assert sum(got) == pytest.approx(1.0, abs=1e-12)


def test_at_or_above_matches(members: list[dict], ts_stats: dict) -> None:
    by_date = _levels_by_date(members)

    for day in ts_stats["days"]:
        levels = by_date[day["date"]]
        # Survival function: the share of members at or above each level, from the top down.
        counts = np.bincount(levels, minlength=3)
        at_or_above = np.cumsum(counts[::-1])[::-1] / levels.size

        assert day["confidence"]["atOrAbove"]["MEDIUM"] == pytest.approx(at_or_above[1], abs=1e-12)
        assert day["confidence"]["atOrAbove"]["HIGH"] == pytest.approx(at_or_above[2], abs=1e-12)


def test_headline_level_matches(members: list[dict], ts_stats: dict) -> None:
    by_date = _levels_by_date(members)

    for day in ts_stats["days"]:
        levels = by_date[day["date"]]
        counts = np.bincount(levels, minlength=3)
        at_or_above = np.cumsum(counts[::-1])[::-1] / levels.size

        # The highest level at least half the members reach; LOW when none of the others do.
        reached = np.flatnonzero(at_or_above[1:] >= 0.5)
        expected = LEVELS[int(reached[-1]) + 1] if reached.size else "LOW"

        assert day["level"] == expected, day["date"]


def test_headline_is_the_members_median_except_on_an_exact_tie(
    members: list[dict], ts_stats: dict
) -> None:
    """The headline should read like the usual single forecast: the median, bar exact ties."""
    by_date = _levels_by_date(members)

    for day in ts_stats["days"]:
        levels = by_date[day["date"]]
        median = float(np.median(levels))
        headline = LEVELS.index(day["level"])

        # np.median splits a tie down the middle; the engine rounds it up, towards caution.
        assert headline >= median
        assert headline - median <= 0.5


def test_agreement_and_label_match(members: list[dict], ts_stats: dict) -> None:
    by_date = _levels_by_date(members)

    for day in ts_stats["days"]:
        levels = by_date[day["date"]]
        headline = LEVELS.index(day["level"])
        agreement = float(np.count_nonzero(levels == headline) / levels.size)

        assert day["confidence"]["agreement"] == pytest.approx(agreement, abs=1e-12)

        if levels.size <= 1:
            expected = "SINGLE_FORECAST"
        elif agreement >= 1:
            expected = "UNANIMOUS"
        elif agreement >= STRONG_AGREEMENT:
            expected = "STRONG"
        else:
            expected = "SPLIT"
        assert day["confidence"]["agreementLabel"] == expected, day["date"]


def test_scores_are_the_member_mean(members: list[dict], ts_stats: dict) -> None:
    by_date = _levels_by_date(members)

    for day in ts_stats["days"]:
        scores = np.array([LEVEL_SCORE[LEVELS[i]] for i in by_date[day["date"]]], dtype=float)
        # numpy rounds halves to even, the engine rounds them up, so allow a point either way
        # only where the mean sits exactly on a half.
        expected = scores.mean()
        assert abs(day["score"] - expected) <= 0.5


def test_the_fixture_actually_disagrees(members: list[dict]) -> None:
    """A fixture where every member agrees would make the comparison above vacuous."""
    by_date = _levels_by_date(members)
    spreads = [np.unique(levels).size for levels in by_date.values()]

    assert max(spreads) > 1
