"""The Python half of the cross-language parity check.

The risk rules exist twice: once in packages/risk-engine (TypeScript, which the web app and
API use) and once here (which the briefing service uses). Nothing used to hold the two
together, so a change to one could leave the other quietly giving a different forecast for
the same weather.

These tests run the shared corpus in packages/risk-engine-parity through this engine and
check it against the forecast the TypeScript engine gave. test/parity.test.ts checks the
other side against the same two files, so neither language can drift alone.

Changing a risk module means regenerating the files (`npm run parity:generate`) and
committing the diff, which shows exactly which forecasts moved.
"""

from __future__ import annotations

import json
from dataclasses import asdict
from pathlib import Path
from typing import Any

import pytest

from bellwether_risk.levels import clamp_score, to_fixed
from bellwether_risk.registry import RISK_MODULES
from bellwether_risk.types import DailyWeather, GroupContext, RiskContext

PARITY_DIR = Path(__file__).resolve().parents[2] / "risk-engine-parity"
REGENERATE = "Run `npm run parity:generate` and commit the result."

# The TypeScript engine's optional hourly fields, which this port does not implement.
# The corpus must stay clear of them: see docs/decisions.md (A106).
UNPORTED_DAY_FIELDS = ("hours",)

_DAY_FIELDS = {
    "date": "date",
    "tempMeanC": "temp_mean_c",
    "tempMaxC": "temp_max_c",
    "tempMinC": "temp_min_c",
    "humidityMeanPct": "humidity_mean_pct",
    "precipitationMm": "precipitation_mm",
    "windSpeedMeanMs": "wind_speed_mean_ms",
    "et0Mm": "et0_mm",
    "soilTempMeanC": "soil_temp_mean_c",
}

_GROUP_FIELDS = {
    "species": "species",
    "livestockClass": "livestock_class",
    "housed": "housed",
    "lastShearingDate": "last_shearing_date",
    "lambingStart": "lambing_start",
    "lambingEnd": "lambing_end",
    "lambsAtGrassThisSpring": "lambs_at_grass_this_spring",
}


def _rename(raw: dict[str, Any], fields: dict[str, str], where: str) -> dict[str, Any]:
    """Map the corpus's camelCase keys onto this port's names, refusing anything unknown."""
    unknown = set(raw) - set(fields)
    assert not unknown, f"{where} has fields this port does not know: {sorted(unknown)}"
    return {fields[key]: value for key, value in raw.items()}


def _day(raw: dict[str, Any]) -> DailyWeather:
    return DailyWeather(**_rename(raw, _DAY_FIELDS, "a corpus day"))


def _context(raw: dict[str, Any]) -> RiskContext:
    group = raw.get("group")
    history = raw.get("history")
    return RiskContext(
        high_exposure_habitat=bool(raw.get("highExposureHabitat", False)),
        group=(
            None
            if group is None
            else GroupContext(**_rename(group, _GROUP_FIELDS, "a corpus group"))
        ),
        history=None if history is None else [_day(d) for d in history],
    )


def _load(name: str) -> dict[str, Any]:
    path = PARITY_DIR / name
    assert path.exists(), f"{path} is missing. {REGENERATE}"
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


_CORPUS = _load("scenarios.json")
_EXPECTED_FILE = _load("expected.json")

SCENARIOS: list[dict[str, Any]] = _CORPUS["scenarios"]
HELPER_CASES: dict[str, Any] = _CORPUS["helperCases"]
EXPECTED: dict[str, Any] = _EXPECTED_FILE["results"]
EXPECTED_HELPERS: dict[str, Any] = _EXPECTED_FILE["helpers"]
SCENARIO_IDS = [s["id"] for s in SCENARIOS]


def _risk_as_json(risk: Any) -> dict[str, Any]:
    """A DailyRisk in the corpus's shape. The field names already match."""
    return asdict(risk)


def _run(scenario: dict[str, Any]) -> dict[str, dict[str, Any]]:
    ctx = _context(scenario["ctx"])
    days = [_day(d) for d in scenario["days"]]
    result: dict[str, dict[str, Any]] = {}
    for module in RISK_MODULES:
        applies = module.applies(ctx, days)
        result[module.id] = {
            "applies": applies,
            "risks": [_risk_as_json(r) for r in module.assess(days, ctx)] if applies else [],
        }
    return result


class TestCorpus:
    def test_the_corpus_is_present_and_not_empty(self) -> None:
        assert len(SCENARIOS) > 0, REGENERATE
        assert len(EXPECTED) == len(SCENARIOS), REGENERATE

    def test_every_scenario_has_an_expectation(self) -> None:
        assert sorted(EXPECTED) == sorted(SCENARIO_IDS), REGENERATE

    def test_the_corpus_avoids_fields_this_port_has_not_implemented(self) -> None:
        """Guards the known gap: hourly THI is TypeScript-only, so the corpus must not use it."""
        for scenario in SCENARIOS:
            for day in scenario["days"] + (scenario["ctx"].get("history") or []):
                present = [f for f in UNPORTED_DAY_FIELDS if f in day]
                assert not present, (
                    f"{scenario['id']} uses {present}, which this port does not implement. "
                    "Port it first, or keep it out of the shared corpus."
                )

    def test_both_engines_know_the_same_modules(self) -> None:
        ours = sorted(m.id for m in RISK_MODULES)
        for scenario_id, expectation in EXPECTED.items():
            assert sorted(expectation) == ours, (
                f"{scenario_id} was recorded for a different set of modules than this port has "
                f"({sorted(expectation)} vs {ours}). {REGENERATE}"
            )


@pytest.mark.parametrize("scenario", SCENARIOS, ids=SCENARIO_IDS)
def test_matches_the_typescript_forecast(scenario: dict[str, Any]) -> None:
    """This port must give the TypeScript engine's forecast, down to the wording."""
    assert _run(scenario) == EXPECTED[scenario["id"]], (
        f"{scenario['id']} ({scenario['about']}) differs from the TypeScript engine. "
        f"If the TypeScript side changed on purpose, {REGENERATE}"
    )


class TestSharedNumberHandling:
    """The shims that copy JavaScript's rounding, checked against the values it gives.

    A weather scenario reaches a halfway value only by chance, so these are pinned directly:
    swapping js_round for Python's own round() passes every scenario but fails here.
    """

    def test_clamp_score_matches_javascript(self) -> None:
        ours = [clamp_score(v) for v in HELPER_CASES["clampScore"]]
        assert ours == EXPECTED_HELPERS["clampScore"], REGENERATE

    def test_to_fixed_matches_javascript(self) -> None:
        for digits in HELPER_CASES["toFixedDigits"]:
            ours = [to_fixed(v, digits) for v in HELPER_CASES["toFixed"]]
            assert ours == EXPECTED_HELPERS["toFixed"][str(digits)], (
                f"toFixed({digits}) differs from JavaScript. {REGENERATE}"
            )

    def test_a_half_rounds_away_from_zero(self) -> None:
        """Python's round() gives 2 for both of these; JavaScript's Math.round gives 2 and 3."""
        assert clamp_score(1.5) == 2
        assert clamp_score(2.5) == 3
