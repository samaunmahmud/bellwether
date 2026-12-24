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

## Calf cold stress

AHDB's _Managing calves in cold weather_ (produced with the Royal Veterinary College, citing
Webster 1981) gives the lower critical temperature (LCT) by age **and** by air speed at calf
height. We use that table rather than AHDB's own one-line rules of thumb, because the table says
what air speed it assumes and the rules of thumb do not.

| Constant                                                 | Value                   | Where it comes from                                                                                                                                                                                                                              |
| -------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `LCT_TABLE.newbornStill` / `newbornWindy`                | 9 °C / 17 °C            | **Published.** AHDB Table 1, newborn (35 kg), at 0.2 m/s and 2.0 m/s.                                                                                                                                                                            |
| `LCT_TABLE.monthOldStill` / `monthOldWindy`              | 0 °C / 9 °C             | **Published.** AHDB Table 1, 1 month (50 kg), at the same two air speeds.                                                                                                                                                                        |
| `LCT_STILL_MS` / `LCT_WINDY_MS`                          | 0.2 / 2.0 m/s           | **Published.** The two air speeds the table is measured at. AHDB elsewhere calls 0.2 m/s "draught-free" and 0.3 m/s "draught on calf — calf will become chilled".                                                                                |
| Interpolation between the four corners                   | linear in age and speed | **Ours.** The table has four corners and no more. Reading it as a plane is our choice; AHDB publishes no curve. We do not extrapolate past the corners.                                                                                          |
| `LCT_MONTH_OLD_DAYS` / `CALF_MAX_AGE_DAYS`               | 28 days                 | **Ours.** AHDB says "1 month"; we read that as 28 days, and stop assessing once the youngest calf is past it, rather than extrapolating.                                                                                                         |
| `HOUSED_AIR_SPEED_MS`                                    | 0.2 m/s                 | **Ours.** Nobody has measured the air speed in the user's shed, so we assume draught-free, which is the kindest reading, and say so in the forecast. A real draught raises a newborn's LCT by 8 °C on AHDB's own figures.                        |
| Outdoor air speed                                        | 10 m wind, clamped      | **Still to verify.** The forecast's 10 m wind is not air speed at calf height, and a hedge or a shelter means the calf feels far less than the mast does. We clamp it into the table's range instead of extrapolating, but the mapping is a gap. |
| `COLD_DEFICIT_HIGH_C`                                    | 5 °C                    | **Ours.** How far below its LCT a calf has to be before HIGH rather than MEDIUM. AHDB steps its feeding advice in 5 °C, so we band in 5 °C.                                                                                                      |
| `FEED_BASE_UNDER_3_WEEKS_C` / `FEED_BASE_OVER_3_WEEKS_C` | 15 °C / 10 °C           | **Published.** AHDB: "Feed an extra 50 g of milk replacer or 0.33 l of whole milk per day for each 5 °C drop below 15 °C" under three weeks, and below 10 °C over three weeks.                                                                   |
| `FEED_STEP_REPLACER_G` / `FEED_STEP_WHOLE_MILK_L`        | 50 g / ⅓ l per 5 °C     | **Published.** The same rule. `extraMilk` reproduces every value in AHDB's own feeding table from it, and the tests check it against that published table rather than against our code.                                                          |

Two things worth knowing about the source:

- **AHDB contradicts itself on the rules of thumb.** The 2015 PDF says the LCT for calves over
  three weeks is "between 6-10 °C"; the current web page says "5-10 °C". Both say "10-15 °C" under
  three weeks. None of those agree with the table's draught-free figures (9 °C newborn, 0 °C at a
  month), because the rules of thumb fold a typical air speed in. We follow the table and say which
  air speed we used.
- **AHDB's feeding table has a rounding slip.** At −5 °C it prints 1.01 l of whole milk for a calf
  over three weeks where the stated rule gives 1.00. Every other cell matches the rule exactly.

The two implementations are checked against each other as well as against the source: the
TypeScript and Python modules were compared over 1,000 combinations of age, air speed, temperature
and housing, and agree on level, score and wording in every one.

Not modelled, because no source we found gives a number for it: the effect of a wet coat or wet
bedding, humidity, and the lag between a cold spell and pneumonia appearing. AHDB and NADIS are
qualitative on all three.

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
- AHDB, _Managing calves in cold weather_ (2015, with the Royal Veterinary College), citing Webster (1981). https://media.ahdb.org.uk/media/Default/Imported%20Publication%20Docs/Managing%20calves%20in%20cold%20weather.pdf
- AHDB, _Calves in cold weather_ (knowledge library, read December 2026). https://ahdb.org.uk/knowledge-library/calves-in-cold-weather
- NADIS, _Viral Pneumonia in Cattle_ (published 19 July 2025), for why a cold, draughty calf is the one that gets pneumonia. https://www.nadis.org.uk/disease-a-z/cattle/viral-pneumonia-in-cattle/
