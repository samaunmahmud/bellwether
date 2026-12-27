from dataclasses import replace

import pytest

from bellwether_risk import (
    DailyWeather,
    DateRange,
    GroupContext,
    add_days,
    assess_staggers,
    flush_score,
    grazing_weather,
    is_flush,
    is_suppressed,
    staggers_applies,
    staggers_history_range,
    staggers_level,
    suppression_count,
    sward_window,
)
from bellwether_risk.staggers import (
    FLUSH_MIN_DAYS,
    FLUSH_RAIN_MM,
    FLUSH_WINDOW_DAYS,
    SWARD_LAG_DAYS,
)
from helpers import day

START = "2026-04-20"


def history(**overrides: object) -> list[DailyWeather]:
    """A run of days ending the day before START."""
    fields: dict[str, object] = {"temp_mean_c": 11, **overrides}
    return [
        day(date=add_days(START, -FLUSH_WINDOW_DAYS + i), **fields)  # type: ignore[arg-type]
        for i in range(FLUSH_WINDOW_DAYS)
    ]


LUSH = history(precipitation_mm=FLUSH_RAIN_MM / FLUSH_WINDOW_DAYS + 0.5)
BARE = history(temp_mean_c=2, precipitation_mm=0)

BEEF = GroupContext(species="cattle", livestock_class="BEEF_CATTLE")
GRAZING_DAY = day(date=START, temp_mean_c=14, precipitation_mm=0, wind_speed_mean_ms=2)
BAD_DAY = day(date=START, temp_mean_c=7, precipitation_mm=9, wind_speed_mean_ms=9)


def test_window_looks_back_only() -> None:
    future = day(date=add_days(START, 3), temp_mean_c=20, precipitation_mm=50)
    w = sward_window(START, [GRAZING_DAY, future])
    assert (w.days_seen, w.rain_mm) == (1, 0)


def test_window_ignores_days_beyond_its_reach() -> None:
    old = day(date=add_days(START, -(FLUSH_WINDOW_DAYS + SWARD_LAG_DAYS)))
    assert sward_window(START, [old, GRAZING_DAY]).days_seen == 1


def test_window_keeps_only_the_most_recent_fortnight() -> None:
    extra = day(date=add_days(START, -FLUSH_WINDOW_DAYS), precipitation_mm=99)
    w = sward_window(START, [extra, *LUSH, GRAZING_DAY])
    assert w.days_seen == FLUSH_WINDOW_DAYS
    assert w.rain_mm < 99


def test_window_still_judges_the_sward_when_the_archive_lags() -> None:
    lagged = [replace(d, date=add_days(d.date, -SWARD_LAG_DAYS)) for d in LUSH]
    w = sward_window(START, lagged)
    # 13, not 14: shifted back, the oldest of those days falls outside the reach.
    assert w.days_seen == FLUSH_WINDOW_DAYS - 1
    assert is_flush(w) is True


def test_window_treats_negative_rain_as_none() -> None:
    assert sward_window(START, [day(date=START, precipitation_mm=-5)]).rain_mm == 0


def test_window_prefers_the_soil_reading() -> None:
    w = sward_window(START, [day(date=START, temp_mean_c=20, soil_temp_mean_c=3)])
    assert (w.growing_days, w.air_only) == (0, False)
    assert sward_window(START, [day(date=START)]).air_only is True


def test_flush_needs_growth_and_moisture() -> None:
    assert is_flush(sward_window(add_days(START, -1), LUSH)) is True
    assert is_flush(sward_window(add_days(START, -1), BARE)) is False
    assert is_flush(sward_window(add_days(START, -1), history(precipitation_mm=0))) is False


def test_empty_window_scores_nothing() -> None:
    empty = sward_window(START, [])
    assert empty.days_seen == 0
    assert flush_score(empty) == 0
    assert is_flush(empty) is False


def test_moisture_part_of_the_score_is_capped() -> None:
    assert flush_score(sward_window(add_days(START, -1), history(precipitation_mm=40))) == 1


def test_grazing_weather_reads_the_day() -> None:
    w = grazing_weather(BAD_DAY)
    assert (w.cold, w.wet, w.windy, w.wind_unknown) == (True, True, True, False)
    assert suppression_count(w) == 3
    assert is_suppressed(w) is True


def test_wind_cannot_be_judged_without_a_reading() -> None:
    w = grazing_weather(day(temp_mean_c=7, precipitation_mm=0))
    assert (w.wind_unknown, w.windy) == (True, False)
    assert is_suppressed(w) is False


def test_one_factor_is_not_suppression() -> None:
    w = grazing_weather(day(temp_mean_c=7, wind_speed_mean_ms=1))
    assert suppression_count(w) == 1
    assert is_suppressed(w) is False


@pytest.mark.parametrize(
    ("flush", "suppressed", "expected"),
    [(True, True, "HIGH"), (True, False, "MEDIUM"), (False, True, "MEDIUM"), (False, False, "LOW")],
)
def test_levels(flush: bool, suppressed: bool, expected: str) -> None:
    assert staggers_level(flush, suppressed) == expected


def test_high_when_both_come_together() -> None:
    [r] = assess_staggers([BAD_DAY], BEEF, LUSH)
    assert r.level == "HIGH"
    assert r.score >= 67
    assert "Sward lush and wet" in r.reason
    assert "cold and wet and windy today" in r.reason


def test_low_on_a_fair_day_after_a_bare_fortnight() -> None:
    [r] = assess_staggers([GRAZING_DAY], BEEF, BARE)
    assert r.level == "LOW"
    assert r.score <= 33
    assert "fair for grazing today" in r.reason


def test_medium_when_only_the_sward_is_lush() -> None:
    [r] = assess_staggers([GRAZING_DAY], BEEF, LUSH)
    assert r.level == "MEDIUM"
    assert 34 <= r.score <= 66


def test_medium_when_only_the_weather_keeps_them_off_the_grass() -> None:
    [r] = assess_staggers([BAD_DAY], BEEF, BARE)
    assert r.level == "MEDIUM"


def test_works_with_no_history() -> None:
    next_day = day(
        date=add_days(START, 1), temp_mean_c=14, precipitation_mm=0, wind_speed_mean_ms=2
    )
    risks = assess_staggers([BAD_DAY, next_day])
    assert len(risks) == 2
    assert risks[0].level == "MEDIUM"
    assert "Sward unknown: only 1 day of weather" in risks[0].reason
    assert "Sward unknown: only 2 days of weather" in risks[1].reason


def test_a_sward_is_not_judged_on_fewer_than_a_week() -> None:
    one_day = sward_window(START, [day(date=START, temp_mean_c=12, precipitation_mm=40)])
    assert one_day.days_seen < FLUSH_MIN_DAYS
    assert is_flush(one_day) is False
    assert flush_score(one_day) == 0


def test_says_where_the_reading_came_from() -> None:
    [air] = assess_staggers([GRAZING_DAY], None, LUSH)
    assert "(air)" in air.reason
    with_soil = [DailyWeather(**{**d.__dict__, "soil_temp_mean_c": 11}) for d in LUSH]
    [soil] = assess_staggers([GRAZING_DAY], None, with_soil)
    assert "(soil)" in soil.reason


def test_notes_a_housed_group() -> None:
    housed = GroupContext(species="cattle", livestock_class="BEEF_CATTLE", housed=True)
    [r] = assess_staggers([BAD_DAY], housed, LUSH)
    assert "housed" in r.reason


def test_says_when_there_is_no_wind_data() -> None:
    [r] = assess_staggers([day(date=START, temp_mean_c=7, precipitation_mm=9)], None, LUSH)
    assert "no wind data" in r.reason


def test_nothing_carries_over_between_days() -> None:
    nxt = day(date=add_days(START, 1), temp_mean_c=14, precipitation_mm=0, wind_speed_mean_ms=1)
    risks = assess_staggers([BAD_DAY, nxt], BEEF, LUSH)
    assert [r.level for r in risks] == ["HIGH", "MEDIUM"]


@pytest.mark.parametrize(
    ("species", "livestock_class", "expected"),
    [
        ("cattle", "DAIRY_COWS", True),
        ("cattle", "BEEF_CATTLE", True),
        ("sheep", "EWES", True),
        ("sheep", "LAMBS", False),
        ("cattle", "CALVES", False),
        ("sheep", "RAMS", False),
        ("sheep", None, False),
    ],
)
def test_applies_to(species: str, livestock_class: str | None, expected: bool) -> None:
    group = GroupContext(species=species, livestock_class=livestock_class)  # type: ignore[arg-type]
    assert staggers_applies(group) is expected


def test_does_not_apply_without_a_group_or_to_an_unknown_species() -> None:
    assert staggers_applies(None) is False
    odd = GroupContext(species="goat", livestock_class="EWES")  # type: ignore[arg-type]
    assert staggers_applies(odd) is False


def test_history_range_is_the_days_the_first_window_needs() -> None:
    assert staggers_history_range(START) == DateRange(
        start=add_days(START, -(FLUSH_WINDOW_DAYS - 1 + SWARD_LAG_DAYS)),
        end=add_days(START, -1),
    )
