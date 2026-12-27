# Was the forecast right?

Every risk level Bellwether shows comes from a named rule with a named threshold. Saying where
those numbers came from answers "is the rule defensible?" — it is what the `TODO(verify source)`
markers in the engine are for, and what the open pull request "Say where each threshold came from"
sets out to finish. Neither answers the question a farmer actually asks:

> You told me High for Thursday. It is Monday. Should I believe you?

`packages/risk-engine-verify` measures that. It asks the engine what it said about a day at each
lead time from one to seven days out, asks it again now the day has been and gone, and counts how
often the two agree.

## What "truth" means here, and what it does not

**Truth is not a reading from a gauge.** There is no sensor in Bellwether's world that records
"a tick was questing" or "a lamb chilled". There is not even a weather station in the loop.

Truth is the level the _same rules_ give when they are fed the most recent estimate of that day's
weather — Open-Meteo's lead-0 series, which is the current model run's view of a day that has
already happened.

So these numbers measure how much a forecast **changed as its day came closer**. That is forecast
consistency, not forecast accuracy. It is worth measuring, because a level that flips between Low
and High at day 5 and settles at day 1 is a level nobody should plan around, and until now nothing
in the project could tell you whether that happens. But it is a weaker claim than it looks, and the
report says so at the top of every run.

Two things it is specifically **not**:

- It is not evidence the thresholds are right. If THI 72 is the wrong number for UK dairy herds,
  this check will happily report a confident, consistent, wrong forecast.
- It is not evidence any animal got ill. No outcome data exists in the project. Measuring the rules
  against real disease would need vet records we do not have and should not guess at.

A stronger truth would be ERA5 reanalysis from Open-Meteo's archive API, which is built from
observations rather than from a forecast model's own analysis. It lags about five days, so a check
run weekly could use it for most of its window. That is the obvious next step and is not done yet.

## Which modules are checked

Open-Meteo's
[Previous Model Runs API](https://open-meteo.com/en/docs/previous-runs-api) documents previous-run
values for hourly temperature, relative humidity, wind speed and precipitation. Five of the seven
modules run on nothing else, so those five can be checked:

| Module               | Reads                                     |
| -------------------- | ----------------------------------------- |
| `tick`               | max and mean temperature, mean humidity   |
| `dog-heatstroke`     | max temperature                           |
| `cattle-heat-stress` | hourly temperature and humidity           |
| `sheep-blowfly`      | mean temperature, mean humidity, rainfall |
| `lamb-chill`         | mean temperature, mean wind, rainfall     |

Two cannot:

| Module        | Why not                                                                                                                                                          |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `liver-fluke` | needs ET₀ (`et0_fao_evapotranspiration`), which the previous-runs API does not serve                                                                             |
| `nematodirus` | needs 6 cm soil temperature, which it does not serve either; and it carries risk forward for 14 days after a hatch, so a day cannot be scored on its own weather |

Both lists live in `src/verifiableModules.ts`, and a test fails if a new risk module appears in the
registry without being added to one of them. A module cannot quietly go unchecked.

### Two things that make the comparison imperfect

- **The app does not aggregate days this way.** `apps/api` asks Open-Meteo for its _daily_ fields
  (`temperature_2m_max` and friends). The previous-runs API serves hourly only, so this check
  builds its own daily figures by averaging, maxing and summing the 24 hours. Forecast and truth
  go through exactly the same aggregation, so the comparison is fair to itself, but a level in the
  report may differ slightly from the level the app showed that day.
- **Gating is bypassed.** Modules are assessed under a plain context — no housing, no lambing
  window, no shearing date — and `appliesTo` is skipped, so every day in the sample is scored. The
  point is to measure the weather rule, not the calendar around it. A day short of all 24 hours at
  either end is dropped rather than averaged from half a day, and the report counts what it threw
  away.

## The scores

Written as the usual 2×2 table: **a** hits (warned, happened), **b** false alarms (warned, did not
happen), **c** misses (not warned, happened), **d** true negatives. Each is counted twice, once for
"at or above Medium" (was the user warned at all) and once for "High" (was the strongest warning
right).

| Score              | Formula             | Reads as                                                            |
| ------------------ | ------------------- | ------------------------------------------------------------------- |
| POD                | `a / (a + c)`       | of the days it happened, the share warned. Perfect 1                |
| FAR                | `b / (a + b)`       | of the days warned, the share that did not happen. Perfect 0        |
| POFD               | `b / (b + d)`       | of the quiet days, the share warned anyway. Perfect 0               |
| Frequency bias     | `(a + b) / (a + c)` | over 1 over-warns, under 1 under-warns. Perfect 1                   |
| Proportion correct | `(a + d) / n`       | share of all days called right. Flattered by quiet weather          |
| CSI                | `a / (a + b + c)`   | hits against everything warned or observed, ignoring the quiet days |

POD, FAR, POFD and frequency bias are as written in the National Weather Service's
[Glossary of Forecast Verification Metrics](https://www.weather.gov/media/owp/oh/rfcdev/docs/Glossary_Forecast_Verification_Metrics.pdf),
which uses the same a/b/c/d letters. Proportion correct and CSI are standard and are written out
above so the code can be read against them.

FAR and POFD are easy to confuse: FAR is conditioned on the forecasts, POFD on the observations.
The glossary makes the same point. Both are reported because a rule can look good on one and bad on
the other.

Across all three levels at once:

| Score            | Reads as                                                                                                                                                        |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Exactly right    | share of days given the right level of the three                                                                                                                |
| HSS              | proportion correct with chance agreement taken off the top: 0 is no better than guessing with the same frequencies, 1 is perfect, negative is worse than chance |
| Mean steps wrong | average distance between the level forecast and the level that came (0, 1 or 2), so Low→High counts double a Low→Medium                                         |

**Every score is reported as `—` rather than a number when it has nothing to divide by.** A week
with no risky days gives no POD; reporting 0 there would read as "caught nothing" when the honest
answer is "nothing to catch".

## Against looking out of the window

Scores on their own flatter a forecast in a climate where most days are quiet. The report therefore
compares the engine with **persistence**: the forecast you make by assuming the risk on the day you
look is the risk on the day you care about.

That is the bar worth clearing. A rule that cannot beat persistence at five days is not telling a
farmer anything they could not have told themselves from the yard. Each lead time is compared over
only the days both cover, so the two are counted on the same sample.

## How the maths is checked

`src/scores.ts` works the scores out by hand. Testing it against numbers written in the same file
would only prove it agrees with itself, so:

- `test/scores.test.ts` checks it against figures worked out by hand in the test, including the
  cases where a score has no denominator.
- `check/metrics_check.py` recomputes **every** score from the same pairs with
  [scikit-learn](https://scikit-learn.org/), where each already exists under another name: POD is
  `recall_score`, FAR is `1 - precision_score`, CSI is `jaccard_score` (the Jaccard index of the
  warned days and the days it happened is `a / (a + b + c)`), proportion correct is
  `accuracy_score`, mean steps wrong is `mean_absolute_error`, and **HSS is Cohen's kappa** —
  `cohen_kappa_score` is the Heidke skill score when the chance term comes from the table's
  margins. It runs on every pull request, over 1,219 pairs in nine cases from perfect to
  always-wrong.
- `test/fixture.test.ts` keeps the two in step: if `src/scores.ts` changes without the fixture
  being regenerated, the Python check would be verifying code that no longer runs, and this fails.

Changing `criticalSuccessIndex` from `a / (a + b + c)` to `a / (a + b)` — one character — makes the
Python check report seven disagreements.

## Running it

```sh
# The deterministic part: no network.
npm run test -w @bellwether/risk-engine-verify
pip install 'scikit-learn>=1.5'
python packages/risk-engine-verify/check/metrics_check.py

# The live check. Talks to Open-Meteo.
npm run verify -w @bellwether/risk-engine-verify -- --out verification-report.md

# Options: --past-days, --max-lead 1-7, --sites wasdale,norfolk, --allow-unreachable
# OPEN_METEO_PREVIOUS_RUNS_URL points the whole run at a stub instead.

# After changing src/scores.ts, regenerate the fixture the Python check reads:
npm run export:fixture -w @bellwether/risk-engine-verify
```

The live check runs in CI weekly and on demand (`.github/workflows/verification.yml`), writing the
report to the run summary and uploading it as an artifact. It is deliberately **not** in `ci.yml`:
a free third-party API being slow must not turn an unrelated pull request red.

Places checked are in `src/sites.ts`: eight public place names across upland and lowland UK
livestock country, from Wasdale to the Norfolk Broads. They are places, not farms or businesses,
and coordinates are rounded to about a kilometre — finer than any model behind the API.

## Licence and attribution

Weather data by [Open-Meteo.com](https://open-meteo.com/), used under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) as its
[licence page](https://open-meteo.com/en/license) requires. Every report carries that credit.
The free tier allows non-commercial use and includes the Previous Model Runs API; nothing here
needs an API key.
