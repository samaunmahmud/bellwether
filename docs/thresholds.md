# Where every number comes from

Bellwether's risk engine is a set of named thresholds. This is the list of them, with the source of
each, so a vet or adviser can argue with the figure rather than guess at it. Every constant in
`packages/risk-engine/src/risks` appears here, and its Python twin in `packages/risk-engine-py` uses
the same value.

Three kinds of entry:

- **Published** — a figure taken from veterinary, parasitological or farming guidance, named below.
  The comment above the constant in the code names the same source.
- **Ours** — a figure we chose, usually a warning band placed below a published threshold so the
  forecast says "nearly" before it says "now". These are judgement, not evidence.
- **Still to verify** — a figure that came from a secondary source, or that we chose and have not
  yet checked against guidance. These keep their `TODO(verify source)` comment in the code.

Nothing here is veterinary advice, and a threshold that is right on average can still be wrong for a
particular farm, breed or field. Bellwether says what the weather is doing and why that matters; the
decision belongs to the farmer and their vet.

## Cattle heat stress

| Constant                          | Value                                         | Where it comes from                                                                                                                                                                                                                             |
| --------------------------------- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| THI formula                       | `(1.8T + 32) − (0.55 − 0.0055·RH)(1.8T − 26)` | **Published.** The form the dairy literature uses for cattle, with T in °C and RH in %.                                                                                                                                                         |
| `THI_MEDIUM`                      | 68                                            | **Published.** Below 68 there is no obvious stress; 68–71 is mild. Cornell's _Environmental stress in dairy cattle_ notes 68 is the figure for the beginning of heat stress in lactating cows.                                                  |
| `THI_HIGH`                        | 72                                            | **Published.** 72 and above is moderate stress; the same note explains that 72 was the older single threshold and is now read as when the effects become noticeable rather than when they begin. NADIS gives the same 68–72 range for UK herds. |
| `THI_SCORE_MIN` / `THI_SCORE_MAX` | 55 / 85                                       | **Ours.** Only the range the 0–100 chart score is drawn over; it changes no level.                                                                                                                                                              |

## Sheep blowfly (_Lucilia sericata_)

| Constant              | Value   | Where it comes from                                                                                                                                                                                                                                         |
| --------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BLOWFLY_COLD_MEAN_C` | 9 °C    | **Published.** Overwintered pupae are stimulated to emerge at soil temperatures of about 9 °C (Elanco, _The complete guide to blowfly control_).                                                                                                            |
| `BLOWFLY_WARM_MEAN_C` | 15 °C   | **Published.** Maggot development needs about 15 °C, so at or above it a strike can run its course.                                                                                                                                                         |
| `BLOWFLY_HUMID_PCT`   | 70 %    | **Ours.** Eggs and first-stage larvae need a humid fleece; the fleece is damper than the air above it, and this is our stand-in for that.                                                                                                                   |
| `BLOWFLY_RAIN_MM`     | 2 mm    | **Still to verify.** Rain wets the fleece and raises the risk a step. Wall et al. (_Medical and Veterinary Entomology_, 2002) build fleece humidity from fleece length and rainfall in a validated UK strike model, but we have not reproduced their index. |
| `BLOWFLY_FLEECE_DAYS` | 42 days | **Still to verify.** MacLeod (1943) identified wool length as the factor dominating susceptibility, and shearing cuts ewe strike by about 95% by drying the fleece, but neither gives a week count for regrowth. Six weeks is ours.                         |

## Ticks (_Ixodes ricinus_)

| Constant                          | Value        | Where it comes from                                                                                                                                                                                               |
| --------------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TICK_ACTIVE_MEAN_C`              | 7 °C         | **Published.** About 7 °C is the lower threshold for questing activity (Perret et al. 2000, confirmed by Randolph & Šumilo 2007); laboratory work puts the metabolic threshold for English populations at 7.0 °C. |
| `TICK_HUMID_PCT`                  | 80 %         | **Published.** Questing ticks need a relative humidity of about 80% or more to avoid drying out; below it they climb down into the mat.                                                                           |
| `TICK_COLD_MEAN_C`                | 5 °C         | **Ours.** A band below the questing threshold, so the forecast can say "not yet, but close".                                                                                                                      |
| `TICK_HOT_MAX_C` / `TICK_DRY_PCT` | 28 °C / 60 % | **Still to verify.** Ticks stop questing when the air dries, but these particular figures are a judgement.                                                                                                        |

## Nematodirus (_Nematodirus battus_)

| Constant                  | Value   | Where it comes from                                                                                                                                                                                                                    |
| ------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEMATODIRUS_HATCH_C`     | 10 °C   | **Published.** SCOPS: hatching follows a period of chill and then "a mean day/night temperature of more than 10 °C" (_Internal Parasites_, §2.3.1); AHDB and the SCOPS Nematodirus Forecast use the same figure.                       |
| `NEMATODIRUS_MAX_HATCH_C` | 17 °C   | **Published.** The same SCOPS sentence puts the upper end at 17 °C. Above it the hatch is no longer synchronised, so a warm spell does not start a mass hatch — though larvae from one that already happened are still on the pasture. |
| `NEMATODIRUS_WARMING_C`   | 8 °C    | **Ours.** A warning band below the hatch figure.                                                                                                                                                                                       |
| `HATCH_CARRY_OVER_DAYS`   | 14 days | **Still to verify.** How long larvae are counted as on pasture after a hatch. SCOPS gives the prepatent period as "as short as 14 days", which is a different thing.                                                                   |
| Season (March–June)       | 3–6     | **Still to verify.** The usual UK spring window; the forecast's own start dates move by weeks between years and stations.                                                                                                              |

A note on the chill. Eggs were long held to need a winter chill before they can hatch. Van Dijk &
Morgan (_Parasites & Vectors_, 2020) found eggs from 90 UK farms varying from 0 to 87% hatching
with no chill at all, a mean of 13%, so Bellwether treats the chill as usual rather than required
and looks only at the warming, which is the part a forecast can see.

## Bluetongue (BTV, _Culicoides_ midges)

| Constant                                 | Value          | Where it comes from                                                                                                                               |
| ---------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BTV_MIN_C`                              | 12 °C          | **Published.** The middle of the 11–13 °C range in Carpenter et al. (2011) for virus replication in the midge; Pirbright also quotes about 12 °C. |
| `BTV_RATE_PER_DEGREE_DAY`                | 0.019          | **Published.** The middle of the 0.017–0.021 range in the same work.                                                                              |
| `BTV_WINDOW_DAYS` / `BTV_HIGH_DAYS`      | 28 / 14 days   | **Still to verify.** How many days of weather are averaged, and where the bands sit. Both ours.                                                   |
| `BTV_CARRY_OVER_DAYS` / `MIDGE_ACTIVE_C` | 90 days / 4 °C | **Still to verify.** From Pirbright's warning that infected midges can still be about into January, and a vet quoted in _Farmers Weekly_.         |

## Lamb chill and liver fluke

Both of these implement a published formula read from secondary sources rather than from the
original paper, so every constant in them is **still to verify**:

| Module      | Constant                                       | Value                         | Note                                                                                                                                                                                                                                      |
| ----------- | ---------------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Lamb chill  | formula coefficients                           | 11.7, 3.1, 40, 481, 418, 0.04 | The chill index of Nixon-Smith (1972) as used by Donnelly (1984); the originals have not been checked. The wind is Open-Meteo's 10 m wind, while the index was developed with wind nearer the ground, so it will tend to overstate chill. |
| Lamb chill  | `CHILL_MEDIUM` / `CHILL_HIGH`                  | 1000 / 1100 kJ/m²/h           | Band edges.                                                                                                                                                                                                                               |
| Lamb chill  | `NEWBORN_DAYS`                                 | 3 days                        | How long after the last lambing date lambs count as newborn.                                                                                                                                                                              |
| Liver fluke | `n(R − P + 5)` in inches                       | —                             | The Ollerenshaw index (Ollerenshaw & Rowlands, 1959), read from secondary sources.                                                                                                                                                        |
| Liver fluke | `FLUKE_RAIN_DAY_MM`                            | 0.2 mm                        | What counts as a rain day. Met Éireann's figure; others use 1 mm.                                                                                                                                                                         |
| Liver fluke | `FLUKE_MONTH_CAP` / `FLUKE_SHOULDER_MONTH_CAP` | 100 / 50                      | Monthly cap, halved for May and October.                                                                                                                                                                                                  |
| Liver fluke | `FLUKE_MEDIUM` / `FLUKE_HIGH`                  | 300 / 400                     | Season-total bands.                                                                                                                                                                                                                       |

## Dog heatstroke

| Constant                                            | Value         | Where it comes from                                                                                                                                                    |
| --------------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HEATSTROKE_MEDIUM_MAX_C` / `HEATSTROKE_HIGH_MAX_C` | 20 °C / 25 °C | **Still to verify.** Daily maximum air temperature. UK guidance is usually written as advice ("walk early, never leave a dog in a car") rather than as numbered bands. |

## Sources

- Cornell University Dairy Environmental Systems Program, _Environmental stress in dairy cattle_.
- NADIS, _Managing heat stress in dairy cows_ (2016).
- Elanco, _The complete guide to blowfly control_.
- Wall, R. et al. (2002), "Development and validation of a simulation model for blowfly strike of sheep", _Medical and Veterinary Entomology_. https://doi.org/10.1046/j.1365-2915.2002.00394.x
- MacLeod, J. (1943), on wool length and susceptibility to strike, as cited by Wall (2002).
- Perret, J.-L. et al. (2000), "Influence of saturation deficit and temperature on _Ixodes ricinus_ tick questing activity", and Randolph, S. & Šumilo, D. (2007).
- Tomkins, J. et al., on the metabolic threshold temperature of _I. ricinus_ by population.
- SCOPS, _Internal Parasites: A Technical Manual for Veterinary Surgeons and Advisers_, §2.3.1, and the SCOPS Nematodirus Forecast. https://www.scops.org.uk/internal-parasites/worms/nematodirus-in-lambs/
- AHDB, _Guard against nematodirus in lambs_. https://ahdb.org.uk/news/guard-against-nematodirus-in-lambs
- Van Dijk, J. & Morgan, E. (2020), "Variation in hatching responses of _Nematodirus battus_ eggs to temperature experiences", _Parasites & Vectors_. https://doi.org/10.1186/s13071-020-04368-9
- Carpenter, S. et al. (2011), on temperature and bluetongue virus replication in _Culicoides_.
- Ollerenshaw, C. B. & Rowlands, W. T. (1959), the liver fluke forecast index.
- Nixon-Smith, W. F. (1972) and Donnelly, J. R. (1984), the lamb chill index.
