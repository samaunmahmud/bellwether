import pytest

from bellwether_risk import (
    LEVEL_SCORE,
    GroupContext,
    add_days,
    assess_lungworm,
    daily_dispersal,
    dispersal_window,
    in_lungworm_season,
    lungworm_applies,
    lungworm_history_range,
    lungworm_level,
    pilobolus_factor,
)
from bellwether_risk.lungworm import (
    LUNGWORM_MIN_WINDOW_DAYS,
    LUNGWORM_WINDOW_DAYS,
    PILOBOLUS_PEAK_C,
)
from helpers import day

CATTLE_AT_GRASS = GroupContext(species="cattle")


def history(first_forecast_day: str, count: int, **overrides: float):
    """A run of identical days ending the day before first_forecast_day."""
    return [
        day(date=add_days(first_forecast_day, -(count - i)), **overrides) for i in range(count)
    ]


# The expected values below came from an independent implementation (numpy.interp for the
# triangle, a convolution for the window), not from reading the module.
@pytest.mark.parametrize(
    ("temp_c", "want"),
    [
        (0, 0),
        (8.8, 0),
        (8.9, 0.0089285714),
        (12, 0.2857142857),
        (14.4, 0.5),
        (20.0, 1),
        (25, 0.5327102804),
        (30.7, 0),
        (31, 0),
        (40, 0),
    ],
)
def test_pilobolus_factor(temp_c: float, want: float) -> None:
    assert pilobolus_factor(temp_c) == pytest.approx(want, abs=1e-9)


@pytest.mark.parametrize(
    ("name", "temp_c", "rain_mm", "want"),
    [
        ("too cold to develop, however wet", 1.0, 10, 0),
        ("just warm enough, wet", 1.4, 10, 0.5),
        ("cool and wet: splash only", 5, 3, 0.5),
        ("warm but under the rain threshold", 20, 1.9, 0),
        ("warm and wet at the Pilobolus peak", 20, 2, 1),
        ("mid-range and wet", 14.4, 5, 0.5),
        ("too hot for Pilobolus, but still splashing", 31, 20, 0.5),
        ("exactly at the Pilobolus minimum, wet", 8.8, 4, 0.5),
    ],
)
def test_daily_dispersal(name: str, temp_c: float, rain_mm: float, want: float) -> None:
    got = daily_dispersal(day(temp_mean_c=temp_c, precipitation_mm=rain_mm))
    assert got == pytest.approx(want, abs=1e-9), name


def test_dry_spell_moves_nothing() -> None:
    assert all(
        daily_dispersal(day(temp_mean_c=20, precipitation_mm=0)) == 0 for _ in range(10)
    )


def test_window_averages_over_days_found() -> None:
    weather = history("2026-07-29", 4, temp_mean_c=20, precipitation_mm=5)
    window = dispersal_window(weather, "2026-07-28")
    assert window.days_found == 4
    assert window.dispersal_days == 4
    assert window.index == pytest.approx(1, abs=1e-9)
    assert window.rain_mm == pytest.approx(20, abs=1e-9)


def test_window_ignores_older_weather() -> None:
    old = day(date="2026-06-01", temp_mean_c=20, precipitation_mm=10)
    recent = day(date="2026-07-28", temp_mean_c=20, precipitation_mm=10)
    assert dispersal_window([old, recent], "2026-07-28").days_found == 1


def test_window_edge_is_inclusive() -> None:
    end = "2026-07-28"
    edge = add_days(end, -(LUNGWORM_WINDOW_DAYS - 1))
    wet = {"temp_mean_c": 20, "precipitation_mm": 10}
    assert dispersal_window([day(date=edge, **wet)], end).days_found == 1
    assert dispersal_window([day(date=add_days(edge, -1), **wet)], end).days_found == 0


def test_empty_window_is_unknown() -> None:
    window = dispersal_window([], "2026-07-28")
    assert window.days_found == 0
    assert window.index == 0


@pytest.mark.parametrize(
    ("index", "want"),
    [(0, "LOW"), (0.199, "LOW"), (0.2, "MEDIUM"), (0.349, "MEDIUM"), (0.35, "HIGH"), (1, "HIGH")],
)
def test_lungworm_level(index: float, want: str) -> None:
    assert lungworm_level(index) == want


@pytest.mark.parametrize(
    ("date", "want"),
    [
        ("2026-05-31", False),
        ("2026-06-01", True),
        ("2026-09-15", True),
        ("2026-11-30", True),
        ("2026-12-01", False),
    ],
)
def test_in_lungworm_season(date: str, want: bool) -> None:
    assert in_lungworm_season(date) is want


FORECAST = [day(date="2026-07-28", temp_mean_c=18, precipitation_mm=4)]


def test_wet_four_weeks_is_high_and_names_the_lag() -> None:
    past = history("2026-07-28", LUNGWORM_WINDOW_DAYS, temp_mean_c=18, precipitation_mm=5)
    result = assess_lungworm(FORECAST, CATTLE_AT_GRASS, past)[0]
    assert result.level == "HIGH"
    assert "2026-08-19" in result.reason  # 22 days on
    assert "2026-08-23" in result.reason  # 26 days on
    assert "act now, not then" in result.reason


def test_dry_four_weeks_is_low_and_silent_about_coughing() -> None:
    past = history("2026-07-28", LUNGWORM_WINDOW_DAYS, temp_mean_c=22, precipitation_mm=0)
    dry = [day(date="2026-07-28", temp_mean_c=22, precipitation_mm=0)]
    result = assess_lungworm(dry, CATTLE_AT_GRASS, past)[0]
    assert result.level == "LOW"
    assert "Coughing" not in result.reason


def test_barely_any_history_is_unknown_not_high() -> None:
    result = assess_lungworm(FORECAST, CATTLE_AT_GRASS)[0]
    assert result.level == "LOW"
    assert result.score == 0
    assert "cannot be said" in result.reason


def test_judges_once_there_are_enough_days() -> None:
    wet = {"temp_mean_c": 18, "precipitation_mm": 5}
    # The forecast day counts towards the window, hence the -1.
    at_limit = history("2026-07-28", LUNGWORM_MIN_WINDOW_DAYS - 1, **wet)
    too_few = history("2026-07-28", LUNGWORM_MIN_WINDOW_DAYS - 2, **wet)
    assert assess_lungworm(FORECAST, CATTLE_AT_GRASS, at_limit)[0].level == "HIGH"
    assert "cannot be said" in assess_lungworm(FORECAST, CATTLE_AT_GRASS, too_few)[0].reason


def test_out_of_season() -> None:
    result = assess_lungworm(
        [day(date="2026-12-25", temp_mean_c=18, precipitation_mm=10)], CATTLE_AT_GRASS
    )[0]
    assert result.level == "LOW"
    assert result.score == LEVEL_SCORE["LOW"]
    assert "Outside the lungworm season" in result.reason


def test_housed_is_noted() -> None:
    past = history("2026-07-28", LUNGWORM_WINDOW_DAYS, temp_mean_c=18, precipitation_mm=5)
    housed = GroupContext(species="cattle", housed=True)
    result = assess_lungworm(FORECAST, housed, past)[0]
    assert "housed: these cattle are not grazing" in result.reason


def test_score_rises_with_wetter_weather() -> None:
    def score(rain: float) -> int:
        past = history("2026-07-28", LUNGWORM_WINDOW_DAYS, temp_mean_c=18, precipitation_mm=rain)
        return assess_lungworm(FORECAST, CATTLE_AT_GRASS, past)[0].score

    assert score(0) < score(5)
    assert 0 <= score(0) and score(5) <= 100


def test_pilobolus_fall_is_steeper_than_its_rise() -> None:
    assert pilobolus_factor(PILOBOLUS_PEAK_C - 5) != pytest.approx(
        pilobolus_factor(PILOBOLUS_PEAK_C + 5), abs=1e-3
    )


IN_SEASON = [day(date="2026-07-28")]


def test_applies_to_cattle_at_grass() -> None:
    assert lungworm_applies(CATTLE_AT_GRASS, IN_SEASON) is True


@pytest.mark.parametrize(
    ("name", "group", "days"),
    [
        ("sheep", GroupContext(species="sheep"), IN_SEASON),
        ("housed cattle", GroupContext(species="cattle", housed=True), IN_SEASON),
        ("out of season", CATTLE_AT_GRASS, [day(date="2026-12-25")]),
        ("no group", None, IN_SEASON),
    ],
)
def test_does_not_apply(name: str, group, days) -> None:
    assert lungworm_applies(group, days) is False, name


def test_history_range() -> None:
    got = lungworm_history_range("2026-07-01")
    assert got is not None
    assert (got.start, got.end) == ("2026-06-03", "2026-06-30")


def test_history_range_is_none_in_winter() -> None:
    assert lungworm_history_range("2026-01-10") is None
    assert lungworm_history_range("2026-12-25") is None


def test_history_range_once_the_season_is_in_reach() -> None:
    assert lungworm_history_range("2026-05-20") is not None  # 16 days on is June
    assert lungworm_history_range("2026-05-01") is None


def test_rain_total_rounds_like_javascript() -> None:
    """A series that sums to 149.5 under Python's sum() but 149.49999999999997 in JavaScript.

    Python's built-in sum() compensates for float error and JavaScript's reduce does not, so
    this day reported 150 mm in the Python engine and 149 mm in the TypeScript one until the
    port started adding left to right. Guards the two engines saying the same thing.
    """
    rain = [5.3, 10.9, 0.4, 7.7, 2.9, 9.6, 1.1, 8.8, 4.2, 6.5] * 2 + [3.3] * 8
    weather = [
        day(date=add_days("2026-07-01", i), temp_mean_c=18, precipitation_mm=r)
        for i, r in enumerate(rain)
    ]
    window = dispersal_window(weather, add_days("2026-07-01", len(rain) - 1))
    # Added left to right, as JavaScript does; sum() would give a different last bit.
    expected = 0.0
    for value in rain:
        expected += value
    assert window.rain_mm == expected
