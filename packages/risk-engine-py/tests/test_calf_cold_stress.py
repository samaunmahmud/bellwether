import pytest

from bellwether_risk import (
    CALF_MAX_AGE_DAYS,
    GroupContext,
    air_speed_for_group,
    assess_calf_cold_stress,
    calf_cold_stress_applies,
    cold_level,
    extra_milk,
    lower_critical_temp,
    youngest_calf_age_days,
)

from helpers import day


def calving(start="2026-02-01", end="2026-02-20", **kw) -> GroupContext:
    return GroupContext(species="cattle", calving_start=start, calving_end=end, **kw)


# The four corners AHDB publishes in "Managing calves in cold weather" (citing Webster 1981).
# These are the published figures, so the test checks the code rather than restating it.
@pytest.mark.parametrize(
    ("age_days", "air_ms", "expected_c"),
    [(0, 0.2, 9), (0, 2.0, 17), (28, 0.2, 0), (28, 2.0, 9)],
)
def test_lct_matches_ahdb_table(age_days, air_ms, expected_c):
    assert lower_critical_temp(age_days, air_ms) == pytest.approx(expected_c)


def test_lct_interpolates_between_the_corners():
    assert lower_critical_temp(14, 0.2) == pytest.approx(4.5)
    assert lower_critical_temp(0, 1.1) == pytest.approx(13)


def test_lct_does_not_extrapolate_past_the_table():
    assert lower_critical_temp(-5, 0.2) == pytest.approx(9)
    assert lower_critical_temp(60, 0.2) == pytest.approx(0)
    assert lower_critical_temp(0, 0) == pytest.approx(9)
    assert lower_critical_temp(0, 9) == pytest.approx(17)


# Every row of AHDB's published table of extra milk needed to hold 0.75 kg/day of growth:
# temperature, then replacer g for birth-3 wk and 3 wk-weaning, then whole milk l for the same.
# AHDB prints 1.01 l where the arithmetic gives 1.00; see docs/thresholds.md.
AHDB_FEED_TABLE = [
    (20, 0, 0, 0.0, 0.0),
    (15, 0, 0, 0.0, 0.0),
    (10, 50, 0, 0.33, 0.0),
    (5, 100, 50, 0.67, 0.33),
    (0, 150, 100, 1.00, 0.67),
    (-5, 200, 150, 1.33, 1.01),
    (-10, 250, 200, 1.67, 1.33),
]


@pytest.mark.parametrize(("temp_c", "young_g", "older_g", "young_l", "older_l"), AHDB_FEED_TABLE)
def test_extra_milk_matches_ahdb_table(temp_c, young_g, older_g, young_l, older_l):
    assert extra_milk(7, temp_c)[0] == pytest.approx(young_g)
    assert extra_milk(28, temp_c)[0] == pytest.approx(older_g)
    assert extra_milk(7, temp_c)[1] == pytest.approx(young_l, abs=0.005)
    # AHDB's 1.01 at -5 °C is a rounding slip in the source; everything else matches to 2 dp.
    assert extra_milk(28, temp_c)[1] == pytest.approx(older_l, abs=0.02)


def test_extra_milk_switches_base_at_three_weeks():
    assert extra_milk(20, 12)[0] > 0
    assert extra_milk(21, 12)[0] == 0


def test_extra_milk_is_never_negative():
    assert extra_milk(0, 30) == (0, 0)


@pytest.mark.parametrize(
    ("deficit", "expected"),
    [(-3, "LOW"), (0, "LOW"), (0.1, "MEDIUM"), (4.9, "MEDIUM"), (5, "HIGH"), (20, "HIGH")],
)
def test_cold_level(deficit, expected):
    assert cold_level(deficit) == expected


def test_youngest_calf_age_days():
    assert youngest_calf_age_days(GroupContext(species="cattle"), "2026-02-01") is None
    assert youngest_calf_age_days(None, "2026-02-01") is None
    assert youngest_calf_age_days(calving(), "2026-01-20") is None
    assert youngest_calf_age_days(calving(), "2026-02-10") == 0
    assert youngest_calf_age_days(calving(), "2026-02-20") == 0
    assert youngest_calf_age_days(calving(), "2026-02-27") == 7


def test_air_speed_for_group():
    windy = day(date="2026-02-05", wind_speed_mean_ms=12)
    assert air_speed_for_group(calving(housed=True), windy) == 0.2
    assert air_speed_for_group(calving(), windy) == 2.0
    assert air_speed_for_group(calving(), day(date="2026-02-05", wind_speed_mean_ms=1.0)) == 1.0
    assert air_speed_for_group(calving(), day(date="2026-02-05", wind_speed_mean_ms=0)) == 0.2
    assert air_speed_for_group(calving(), day(date="2026-02-05")) == 0.2


def test_low_without_calving_dates():
    (risk,) = assess_calf_cold_stress([day(date="2026-02-05")], GroupContext(species="cattle"))
    assert risk.level == "LOW"
    assert "No calving dates" in risk.reason


def test_low_once_calves_are_over_a_month():
    (risk,) = assess_calf_cold_stress([day(date="2026-04-01", temp_min_c=-5)], calving())
    assert risk.level == "LOW"
    assert "over a month old" in risk.reason


def test_frosty_night_with_newborns_indoors_is_high():
    (risk,) = assess_calf_cold_stress(
        [day(date="2026-02-10", temp_min_c=-1, temp_mean_c=1)], calving(housed=True)
    )
    assert risk.level == "HIGH"
    assert "newborn calves" in risk.reason
    assert "draught-free" in risk.reason
    assert risk.score == 100


def test_feeding_figure_appears_below_the_lct():
    (risk,) = assess_calf_cold_stress(
        [day(date="2026-02-10", temp_min_c=0, temp_mean_c=0)], calving(housed=True)
    )
    assert "150 g more milk replacer" in risk.reason
    assert "1.00 l of whole milk" in risk.reason


def test_no_feeding_figure_when_warm_enough():
    (risk,) = assess_calf_cold_stress(
        [day(date="2026-02-10", temp_min_c=14, temp_mean_c=15)], calving(housed=True)
    )
    assert risk.level == "LOW"
    assert "milk replacer" not in risk.reason


def test_wind_outdoors_makes_the_same_night_worse():
    d = day(date="2026-02-10", temp_min_c=5, temp_mean_c=6, wind_speed_mean_ms=2)
    (indoors,) = assess_calf_cold_stress([d], calving(housed=True))
    (outdoors,) = assess_calf_cold_stress([d], calving())
    assert indoors.level == "MEDIUM"
    assert outdoors.level == "HIGH"
    assert outdoors.score > indoors.score


def test_one_result_per_day():
    days = [day(date="2026-02-10"), day(date="2026-02-11"), day(date="2026-02-12")]
    assert len(assess_calf_cold_stress(days, calving())) == 3


def test_applies_to():
    days = [day(date="2026-02-10"), day(date="2026-02-16")]
    assert calf_cold_stress_applies(calving(), days) is True
    assert calf_cold_stress_applies(calving("2026-01-01", "2026-01-20"), days) is True
    assert calf_cold_stress_applies(calving("2025-11-01", "2025-12-01"), days) is False
    assert calf_cold_stress_applies(calving("2026-06-01", "2026-06-20"), days) is False
    assert calf_cold_stress_applies(GroupContext(species="cattle"), days) is False
    assert calf_cold_stress_applies(calving(), []) is False
    sheep = GroupContext(species="sheep", calving_start="2026-02-01", calving_end="2026-02-20")
    assert calf_cold_stress_applies(sheep, days) is False


def test_table_covers_one_month():
    assert CALF_MAX_AGE_DAYS == 28
