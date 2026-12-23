import math
from dataclasses import replace

import pytest

from bellwether_risk import (
    BTV_MIN_C,
    BTV_WINDOW_DAYS,
    DailyWeather,
    DateRange,
    GroupContext,
    add_days,
    assess_bluetongue,
    bluetongue_applies,
    bluetongue_history_range,
    days_to_develop,
    development_per_day,
    spread_level,
)
from helpers import day

EWES = GroupContext(species="sheep", livestock_class="EWES")


def run(before: str, count: int, temp_mean_c: float) -> list[DailyWeather]:
    """`count` days ending the day before `before`, all at the same mean temperature."""
    return [
        day(date=add_days(before, -(count - i)), temp_mean_c=temp_mean_c) for i in range(count)
    ]


def temps(days: list[DailyWeather]) -> dict[str, float]:
    return {d.date: d.temp_mean_c for d in days}


def on(today: DailyWeather, history: list[DailyWeather], group: GroupContext = EWES):
    return assess_bluetongue([today], group, history)[0]


def test_development_needs_warmth_above_the_minimum() -> None:
    assert BTV_MIN_C == 12
    assert development_per_day(12) == 0
    assert development_per_day(13) == pytest.approx(0.019)
    assert development_per_day(22) == pytest.approx(0.19)


@pytest.mark.parametrize(
    ("days", "level"),
    [(5, "HIGH"), (14, "HIGH"), (14.1, "MEDIUM"), (28, "MEDIUM"), (28.1, "LOW"), (math.inf, "LOW")],
)
def test_spread_level(days: float, level: str) -> None:
    assert spread_level(days) == level


def test_days_to_develop() -> None:
    assert days_to_develop(temps(run("2026-08-01", 13, 20)), "2026-08-01") is None
    # 20°C is 8 above the minimum: 8 × 0.019 = 0.152 a day, so about 6.6 days.
    assert days_to_develop(temps(run("2026-08-01", 28, 20)), "2026-08-01") == pytest.approx(
        6.58, abs=0.01
    )
    cold = run("2026-11-01", BTV_WINDOW_DAYS, 6)
    warm_before = run(cold[0].date, 20, 25)
    assert days_to_develop(temps([*warm_before, *cold]), "2026-11-01") == math.inf


def test_warm_summer_is_high() -> None:
    result = on(day(date="2026-08-01", temp_mean_c=20), run("2026-08-01", BTV_WINDOW_DAYS, 20))
    assert result.level == "HIGH"
    assert result.reason == (
        "At the last four weeks' temperatures the virus needs about 7 days "
        "to develop in a midge: warm enough to spread quickly"
    )


def test_cool_autumn_is_medium_then_carries_over() -> None:
    slow = on(day(date="2026-10-01", temp_mean_c=14), run("2026-10-01", BTV_WINDOW_DAYS, 14))
    assert slow.level == "MEDIUM"
    assert "about 26 days to develop in a midge: warm enough to spread slowly" in slow.reason

    after_summer = [*run("2026-10-15", 40, 20), *run("2026-12-01", 46, 8)]
    carried = on(day(date="2026-12-01", temp_mean_c=8), after_summer)
    assert carried.level == "MEDIUM"
    assert carried.reason == (
        "Now too cool for new spread, but midges infected before 2026-11-04 may still be biting"
    )


def test_long_cold_and_freezing_days_are_low() -> None:
    long_cold = on(day(date="2026-03-01", temp_mean_c=6), run("2026-03-01", 120, 6))
    assert long_cold.reason == "Too cool for the virus to develop in midges"

    after_summer = [*run("2026-10-20", 40, 20), *run("2026-12-01", 41, 2)]
    freezing = on(day(date="2026-12-01", temp_mean_c=1.5), after_summer)
    assert freezing.level == "LOW"
    assert freezing.reason == "Mean 1.5°C: too cold for midges to be active"


def test_unknown_days_before_the_window_stay_low() -> None:
    # Only three weeks of weather: the days before that can't be judged, so nothing carries over.
    result = on(day(date="2026-03-01", temp_mean_c=6), run("2026-03-01", 21, 6))
    assert result.level == "LOW"
    assert result.reason == "Too cool for the virus to develop in midges"


def test_says_when_it_cannot_judge() -> None:
    result = on(day(date="2026-08-01", temp_mean_c=20), run("2026-08-01", 5, 20))
    assert (result.level, result.score) == ("LOW", 0)
    assert result.reason == "Not enough past weather to judge bluetongue spread"


def test_housed_is_noted_but_not_made_safe() -> None:
    result = on(
        day(date="2026-08-01", temp_mean_c=20),
        run("2026-08-01", BTV_WINDOW_DAYS, 20),
        replace(EWES, housed=True),
    )
    assert result.level == "HIGH"
    assert result.reason.endswith("(housed: fewer bites, but midges do come indoors)")


def test_applies_and_history_range() -> None:
    warm = run("2026-08-01", BTV_WINDOW_DAYS, 20)
    today = [day(date="2026-08-01", temp_mean_c=20)]
    assert bluetongue_applies(EWES, today, warm)
    assert bluetongue_applies(GroupContext(species="cattle"), today, warm)
    assert not bluetongue_applies(None, today, warm)
    assert not bluetongue_applies(EWES, today)
    assert not bluetongue_applies(EWES, [], warm)
    assert bluetongue_history_range("2026-08-01") == DateRange("2026-04-05", "2026-07-31")
    assert assess_bluetongue([]) == []
