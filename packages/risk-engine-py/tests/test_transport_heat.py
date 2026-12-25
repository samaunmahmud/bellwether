import pytest
from bellwether_risk import (
    TRANSPORT_GUIDANCE_MAX_C,
    GroupContext,
    apparent_temperature_c,
    assess_transport_heat,
    transport_heat_applies,
)
from helpers import day

# The independent reference for the apparent-temperature formula. Installed by the dev extra,
# but skipped rather than failed if someone runs the tests without it.
thermofeel = pytest.importorskip("thermofeel", reason="independent reference implementation")
np = pytest.importorskip("numpy")

CATTLE = GroupContext(species="cattle")


def assess(group: GroupContext = CATTLE, **overrides):
    return assess_transport_heat([day(**overrides)], group)[0]


def sheep(last_shearing_date):
    return GroupContext(species="sheep", last_shearing_date=last_shearing_date)


class TestApparentTemperature:
    """Checked against ECMWF thermofeel, which implements the same Steadman (1984) formula."""

    @pytest.mark.parametrize("temp_c", [-5.0, 0.0, 10.0, 18.5, 25.0, 30.0, 35.0, 40.0])
    @pytest.mark.parametrize("humidity_pct", [20.0, 50.0, 75.0, 100.0])
    @pytest.mark.parametrize("wind_ms", [0.0, 2.0, 5.0, 11.0])
    def test_matches_thermofeel(self, temp_c, humidity_pct, wind_ms):
        want = (
            float(
                thermofeel.calculate_apparent_temperature(
                    np.array([temp_c + 273.15]), np.array([wind_ms]), np.array([humidity_pct])
                )[0]
            )
            - 273.15
        )
        assert apparent_temperature_c(temp_c, humidity_pct, wind_ms) == pytest.approx(
            want, abs=1e-9
        )

    def test_rises_with_humidity_and_falls_with_wind(self):
        assert apparent_temperature_c(28, 90, 2) > apparent_temperature_c(28, 30, 2)
        assert apparent_temperature_c(28, 60, 8) < apparent_temperature_c(28, 60, 1)


class TestAgainstTheGuidance:
    def test_high_above_the_limit(self):
        result = assess(temp_max_c=32, humidity_mean_pct=50)
        assert result.level == "HIGH"
        assert "32.0°C" in result.reason
        assert f"{TRANSPORT_GUIDANCE_MAX_C}°C guidance" in result.reason

    def test_never_calls_a_journey_illegal(self):
        for temp in (20, 28, 32, 40):
            reason = assess(temp_max_c=temp).reason.lower()
            assert "illegal" not in reason
            assert "offence" not in reason
            assert "unlawful" not in reason

    def test_exactly_thirty_is_within_the_guidance(self):
        # The guidance says "over 30°C", so 30 itself is not over it.
        result = assess(temp_max_c=30, humidity_mean_pct=20, wind_speed_mean_ms=6)
        assert result.level == "MEDIUM"
        assert "within 3°C" in result.reason

    def test_medium_within_the_margin(self):
        assert assess(temp_max_c=27, humidity_mean_pct=20, wind_speed_mean_ms=6).level == "MEDIUM"
        assert assess(temp_max_c=26.9, humidity_mean_pct=20, wind_speed_mean_ms=6).level == "LOW"

    def test_low_on_an_ordinary_day(self):
        result = assess(temp_max_c=18)
        assert result.level == "LOW"
        assert result.reason == "Peak 18.0°C: no transport heat concern"


class TestFeelsLike:
    def test_medium_when_the_air_is_under_but_it_feels_over(self):
        result = assess(temp_max_c=28, humidity_mean_pct=90)
        assert apparent_temperature_c(28, 90, 0) > TRANSPORT_GUIDANCE_MAX_C
        assert result.level == "MEDIUM"
        assert "feels like" in result.reason
        assert "once humidity is counted" in result.reason

    def test_missing_wind_is_treated_as_calm(self):
        still = assess(temp_max_c=28, humidity_mean_pct=90)
        breezy = assess(temp_max_c=28, humidity_mean_pct=90, wind_speed_mean_ms=8)
        assert "feels like" in still.reason
        assert "feels like" not in breezy.reason

    def test_humidity_alone_does_not_raise_a_cool_day(self):
        assert assess(temp_max_c=14, humidity_mean_pct=100).level == "LOW"


class TestFullFleece:
    def test_raises_medium_to_high(self):
        result = assess(sheep("2026-04-01"), date="2026-07-01", temp_max_c=28, humidity_mean_pct=40)
        assert result.level == "HIGH"
        assert "shorn 91 days ago" in result.reason
        assert "full fleece" in result.reason

    def test_recently_shorn_flock_is_not_raised(self):
        result = assess(sheep("2026-06-20"), date="2026-07-01", temp_max_c=28, humidity_mean_pct=40)
        assert result.level == "MEDIUM"
        assert "fleece" not in result.reason

    def test_missing_shearing_date_is_said_out_loud(self):
        result = assess(sheep(None), date="2026-07-01", temp_max_c=28, humidity_mean_pct=40)
        assert "no shearing date is recorded" in result.reason

    def test_low_day_is_left_alone(self):
        result = assess(sheep("2026-01-01"), date="2026-07-01", temp_max_c=15)
        assert result.level == "LOW"
        assert "fleece" not in result.reason

    def test_cattle_have_no_fleece(self):
        group = GroupContext(species="cattle", last_shearing_date="2026-01-01")
        result = assess(group, date="2026-07-01", temp_max_c=28, humidity_mean_pct=40)
        assert result.level == "MEDIUM"
        assert "fleece" not in result.reason


class TestWhenItApplies:
    def test_stays_out_of_the_way_when_nothing_is_near_the_limit(self):
        assert transport_heat_applies([day(temp_max_c=20), day(temp_max_c=24)]) is False

    def test_applies_within_the_margin(self):
        assert transport_heat_applies([day(temp_max_c=20), day(temp_max_c=27)]) is True

    def test_applies_when_a_day_only_feels_over_the_limit(self):
        assert transport_heat_applies([day(temp_max_c=26, humidity_mean_pct=95)]) is True


class TestScores:
    def test_rises_with_temperature_and_stays_in_range(self):
        assert assess(temp_max_c=10).score == 0
        assert assess(temp_max_c=25).score > assess(temp_max_c=20).score
        assert assess(temp_max_c=40).score == 100
