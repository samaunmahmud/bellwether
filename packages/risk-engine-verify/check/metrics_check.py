"""Check the TypeScript verification maths against scikit-learn.

packages/risk-engine-verify works out its scores by hand in src/scores.ts. Testing those against
numbers written in the same file would only prove it is consistent with itself, so this script
recomputes every score from the same pairs using scikit-learn, where each one already exists
under a different name:

    POD                 = recall_score
    FAR                 = 1 - precision_score
    POFD                = false positives / (false positives + true negatives), from
                          confusion_matrix
    frequency bias      = (tp + fp) / (tp + fn), from confusion_matrix
    proportion correct  = accuracy_score
    critical success    = jaccard_score  (the Jaccard index of the warned days and the days it
                                          happened is tp / (tp + fp + fn), which is the CSI)
    Heidke skill score  = cohen_kappa_score  (Cohen's kappa is the Heidke skill score when the
                                              chance term comes from the table's margins)
    mean steps wrong    = mean_absolute_error over the levels as 0, 1, 2

Run: python check/metrics_check.py
Exits non-zero and prints every disagreement if the two sides differ by more than 1e-12.
"""

from __future__ import annotations

import json
import sys
import warnings
from pathlib import Path

import numpy as np
from sklearn.exceptions import UndefinedMetricWarning
from sklearn.metrics import (
    accuracy_score,
    cohen_kappa_score,
    confusion_matrix,
    jaccard_score,
    mean_absolute_error,
    precision_score,
    recall_score,
)

TOLERANCE = 1e-12
LEVELS = ["LOW", "MEDIUM", "HIGH"]
BY_CODE = {"L": "LOW", "M": "MEDIUM", "H": "HIGH"}
FIXTURE = Path(__file__).resolve().parent.parent / "test" / "fixtures" / "metrics-cases.json"


class Mismatch(Exception):
    pass


def rank(level: str) -> int:
    return LEVELS.index(level)


def decode(encoded: str) -> list[dict[str, str]]:
    """'H>L M>M' back into pairs. src/exportFixture.ts writes this form."""
    if not encoded.strip():
        return []
    pairs = []
    for code in encoded.split(" "):
        forecast, _, truth = code.partition(">")
        if forecast not in BY_CODE or truth not in BY_CODE:
            raise Mismatch(f'Cannot read pair "{code}"')
        pairs.append({"forecast": BY_CODE[forecast], "truth": BY_CODE[truth]})
    return pairs


def compare(failures: list[str], case: str, score: str, ours, theirs) -> None:
    """ours is what TypeScript said (a number or None); theirs is sklearn's, or None if undefined."""
    if ours is None or theirs is None:
        if ours is not None or theirs is not None:
            failures.append(
                f"{case}/{score}: TypeScript said {ours!r}, this script said {theirs!r} "
                "(one of them thinks the score is undefined and the other does not)"
            )
        return
    if abs(float(ours) - float(theirs)) > TOLERANCE:
        failures.append(f"{case}/{score}: TypeScript {ours!r} vs sklearn {theirs!r}")


def check_threshold(failures: list[str], case: str, label: str, pairs, expected, threshold: int):
    """Scores for one yes/no split: 'at or above Medium' (1) or 'High' (2)."""
    y_pred = np.array([1 if rank(p["forecast"]) >= threshold else 0 for p in pairs], dtype=int)
    y_true = np.array([1 if rank(p["truth"]) >= threshold else 0 for p in pairs], dtype=int)
    name = f"{case}/{label}"
    total = len(pairs)

    if total == 0:
        for score in ("pod", "far", "pofd", "frequencyBias", "proportionCorrect",
                      "criticalSuccessIndex", "baseRate"):
            compare(failures, name, score, expected[score], None)
        if expected["total"] != 0:
            failures.append(f"{name}/total: TypeScript {expected['total']} vs 0")
        return

    tn, fp, fn, tp = confusion_matrix(y_true, y_pred, labels=[0, 1]).ravel()

    table = expected["table"]
    for key, mine in (("hits", tp), ("falseAlarms", fp), ("misses", fn), ("trueNegatives", tn)):
        if table[key] != int(mine):
            failures.append(f"{name}/table.{key}: TypeScript {table[key]} vs sklearn {int(mine)}")
    if expected["total"] != total:
        failures.append(f"{name}/total: TypeScript {expected['total']} vs {total}")

    observed = tp + fn          # days it happened
    warned = tp + fp            # days warned
    quiet = fp + tn             # days it did not happen

    compare(failures, name, "baseRate", expected["baseRate"], observed / total)
    compare(failures, name, "pod",
            expected["pod"],
            recall_score(y_true, y_pred, zero_division=0) if observed else None)
    compare(failures, name, "far",
            expected["far"],
            1 - precision_score(y_true, y_pred, zero_division=0) if warned else None)
    compare(failures, name, "pofd", expected["pofd"], fp / quiet if quiet else None)
    compare(failures, name, "frequencyBias",
            expected["frequencyBias"], warned / observed if observed else None)
    compare(failures, name, "proportionCorrect",
            expected["proportionCorrect"], accuracy_score(y_true, y_pred))
    compare(failures, name, "criticalSuccessIndex",
            expected["criticalSuccessIndex"],
            jaccard_score(y_true, y_pred, zero_division=0) if (tp + fp + fn) else None)


def check_overall(failures: list[str], case: str, pairs, expected):
    """Scores that use all three levels at once."""
    name = f"{case}/overall"
    total = len(pairs)
    if expected["total"] != total:
        failures.append(f"{name}/total: TypeScript {expected['total']} vs {total}")

    if total == 0:
        for score in ("proportionCorrect", "heidkeSkillScore", "meanLevelError"):
            compare(failures, name, score, expected[score], None)
        return

    y_pred = np.array([rank(p["forecast"]) for p in pairs], dtype=int)
    y_true = np.array([rank(p["truth"]) for p in pairs], dtype=int)

    matrix = confusion_matrix(y_true, y_pred, labels=[0, 1, 2])
    # Ours is forecast down the rows; sklearn's is truth down the rows, so transpose to compare.
    ours = np.array(expected["matrix"], dtype=int)
    if not np.array_equal(ours, matrix.T):
        failures.append(f"{name}/matrix: TypeScript {ours.tolist()} vs sklearn {matrix.T.tolist()}")

    compare(failures, name, "proportionCorrect",
            expected["proportionCorrect"], accuracy_score(y_true, y_pred))
    compare(failures, name, "meanLevelError",
            expected["meanLevelError"], mean_absolute_error(y_true, y_pred))

    # Cohen's kappa is undefined when chance agreement is already perfect, which happens when
    # every day sat in the same level. sklearn returns nan there; src/scores.ts returns null.
    with warnings.catch_warnings():
        # Expected for a case where every day sat in one level; handled on the next line.
        warnings.simplefilter("ignore", UndefinedMetricWarning)
        kappa = cohen_kappa_score(y_true, y_pred, labels=[0, 1, 2])
    compare(failures, name, "heidkeSkillScore",
            expected["heidkeSkillScore"], None if np.isnan(kappa) else kappa)


def main() -> int:
    if not FIXTURE.exists():
        print(f"Fixture not found: {FIXTURE}\n"
              "Run: npm run export:fixture -w @bellwether/risk-engine-verify", file=sys.stderr)
        return 2

    fixture = json.loads(FIXTURE.read_text())
    if fixture.get("levels") != LEVELS:
        print(f"Level order changed: fixture says {fixture.get('levels')}, "
              f"this script assumes {LEVELS}", file=sys.stderr)
        return 2

    failures: list[str] = []
    pair_count = 0
    for case in fixture["cases"]:
        pairs = decode(case["pairs"])
        pair_count += len(pairs)
        check_threshold(failures, case["name"], "medium", pairs, case["expected"]["medium"], 1)
        check_threshold(failures, case["name"], "high", pairs, case["expected"]["high"], 2)
        check_overall(failures, case["name"], pairs, case["expected"]["overall"])

    if failures:
        print(f"{len(failures)} disagreement(s) between src/scores.ts and scikit-learn:\n",
              file=sys.stderr)
        for failure in failures:
            print(f"  - {failure}", file=sys.stderr)
        return 1

    print(f"scikit-learn agrees with src/scores.ts on all {len(fixture['cases'])} cases "
          f"({pair_count} pairs).")
    return 0


if __name__ == "__main__":
    sys.exit(main())
