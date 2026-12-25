"""The risk modules this engine knows about, behind one uniform call.

The TypeScript engine has `registry.ts`, where every module is a `RiskModule` with the same
`assess(days, ctx)` and `appliesTo(ctx, days)` shape. This port had the rules but no registry:
each module was its own function with its own signature, so callers had to know which extras
each one wanted, and nothing could iterate over "every module" the way the TypeScript side can.

This module closes that gap. The ids and the order match `registry.ts`, which is what the
cross-language parity check relies on.
"""

from collections.abc import Callable
from dataclasses import dataclass, field

from .cattle_heat_stress import assess_cattle_heat_stress
from .dog_heatstroke import assess_dog_heatstroke
from .lamb_chill import assess_lamb_chill, lamb_chill_applies
from .liver_fluke import assess_liver_fluke, liver_fluke_applies, liver_fluke_history_range
from .nematodirus import assess_nematodirus, nematodirus_applies
from .sheep_blowfly import assess_sheep_blowfly
from .tick import assess_tick
from .types import AnimalCategory, DailyRisk, DailyWeather, DateRange, RiskContext

Assess = Callable[[list[DailyWeather], RiskContext], list[DailyRisk]]
Applies = Callable[[RiskContext, list[DailyWeather]], bool]
HistoryRange = Callable[[str], DateRange]


@dataclass(frozen=True)
class RiskModule:
    """One risk, described the same way as in registry.ts."""

    id: str
    name: str
    category: AnimalCategory
    animals: tuple[str, ...]
    assess: Assess
    # Modules without an opinion apply everywhere, which is the TypeScript default.
    applies_to: Applies | None = field(default=None)
    history_range: HistoryRange | None = field(default=None)

    def applies(self, ctx: RiskContext, days: list[DailyWeather]) -> bool:
        return True if self.applies_to is None else self.applies_to(ctx, days)


# Each module's own function wants only the part of the context it uses, so the adapters
# below pull that out. Keeping them here means the rules themselves stay plain functions.
RISK_MODULES: tuple[RiskModule, ...] = (
    RiskModule(
        id="tick",
        name="Tick activity",
        category="pet",
        animals=("dog", "cat"),
        assess=lambda days, ctx: assess_tick(days, ctx.high_exposure_habitat),
    ),
    RiskModule(
        id="dog-heatstroke",
        name="Heatstroke (dogs)",
        category="pet",
        animals=("dog",),
        assess=lambda days, ctx: assess_dog_heatstroke(days),
    ),
    RiskModule(
        id="cattle-heat-stress",
        name="Heat stress (cattle)",
        category="farm",
        animals=("cattle",),
        assess=lambda days, ctx: assess_cattle_heat_stress(days, ctx.group),
    ),
    RiskModule(
        id="sheep-blowfly",
        name="Blowfly strike (sheep)",
        category="farm",
        animals=("sheep",),
        assess=lambda days, ctx: assess_sheep_blowfly(days, ctx.group),
    ),
    RiskModule(
        id="lamb-chill",
        name="Lamb chill",
        category="farm",
        animals=("sheep",),
        assess=lambda days, ctx: assess_lamb_chill(days, ctx.group),
        applies_to=lambda ctx, days: lamb_chill_applies(ctx.group, days),
    ),
    RiskModule(
        id="liver-fluke",
        name="Liver fluke",
        category="farm",
        animals=("sheep", "cattle"),
        assess=lambda days, ctx: assess_liver_fluke(days, ctx.history),
        applies_to=lambda ctx, days: liver_fluke_applies(ctx.history, days),
        history_range=liver_fluke_history_range,
    ),
    RiskModule(
        id="nematodirus",
        name="Nematodirus hatch (lambs)",
        category="farm",
        animals=("sheep",),
        assess=lambda days, ctx: assess_nematodirus(days, ctx.group),
        applies_to=lambda ctx, days: nematodirus_applies(ctx.group, days),
    ),
)


def get_risk_modules(category: AnimalCategory | None = None) -> list[RiskModule]:
    return [m for m in RISK_MODULES if category is None or m.category == category]


def modules_for_group(ctx: RiskContext, days: list[DailyWeather]) -> list[RiskModule]:
    """The farm modules for a livestock group: its species' modules that say they apply."""
    group = ctx.group
    if group is None:
        return []
    return [
        m for m in get_risk_modules("farm") if group.species in m.animals and m.applies(ctx, days)
    ]


def history_range_for(
    modules: list[RiskModule], first_forecast_day: str
) -> DateRange | None:
    """One date range covering all the past weather the given modules need, or None."""
    ranges = [m.history_range(first_forecast_day) for m in modules if m.history_range is not None]
    if not ranges:
        return None
    return DateRange(
        start=min(r.start for r in ranges),
        end=max(r.end for r in ranges),
    )
