#!/usr/bin/env python3
"""Independent small-case oracle for a schedule, a bounded attempt policy or a personal pace."""
import argparse
import json
import math
from fractions import Fraction
from pathlib import Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def ticks(value):
    require(type(value) is int and value >= 0, "Use nonnegative integer ticks in one named unit")
    return value


def names(values):
    require(
        isinstance(values, list)
        and all(isinstance(v, str) and v.strip() for v in values)
        and len(values) == len(set(values)),
        "Distinct, nonempty names required",
    )
    return values


def schedule(jobs):
    """Earliest times on a fixed precedence graph. Never silently order competing work."""
    ids = names([job["id"] for job in jobs])
    pending = dict(zip(ids, jobs))
    finish, missed, calendar = {}, [], {}
    while pending:
        before = len(pending)
        for key, job in list(pending.items()):
            deps = names(job.get("after", []))
            require(set(deps) <= set(ids), f"Unknown predecessor for {key}")
            if not set(deps) <= finish.keys():
                continue
            start = max([ticks(job.get("opens", 0))] + [finish[k] for k in deps])
            end = start + ticks(job["duration"])
            if "latestFinish" in job and end > ticks(job["latestFinish"]):
                missed.append(key)
            for lane in names(job["uses"]):
                calendar.setdefault(lane, []).append((start, end, key))
            finish[key] = end
            del pending[key]
        require(len(pending) < before, "Dependency cycle")
    busy = {}
    for lane, spans in calendar.items():
        done = busy[lane] = 0
        for begin, end, key in sorted(spans):
            if end == begin:
                continue
            require(begin >= done, f"Overbooked {lane} at {key}. Supply a real order")
            busy[lane] += end - begin
            done = end
    return dict(elapsed=max(finish.values(), default=0), busy=busy, finish=finish, missed=sorted(missed))


def attempts(trials, target=0.9):
    """Conditional chance, cost and reset per attempt. Stop on success or at the cap."""
    require(type(target) in (int, float) and 0 < target <= 1, "Invalid target")
    require(isinstance(trials, list) and trials, "Supply at least one eligible attempt")
    # Compare cumulative chances as exact fractions of the supplied decimals.
    # Even a small tolerance can make a rare drop appear due an attempt early.
    reach = Fraction(1)
    target = Fraction(str(target))
    effort = delay = count = Fraction(0)
    first = None
    for i, trial in enumerate(trials, 1):
        p = trial["chance"]
        require(type(p) in (int, float) and 0 <= p <= 1, "Unknown or invalid conditional chance")
        p = Fraction(str(p))
        count += reach
        effort += reach * (p * ticks(trial["win"]) + (1 - p) * ticks(trial["fail"]))
        reach *= 1 - p
        if first is None and 1 - reach >= target:
            first = i
        if i < len(trials):
            effort += reach * ticks(trial.get("retryWork", 0))
            delay += reach * ticks(trial.get("wait", 0))
    return dict(
        chance=float(1 - reach),
        meanAttempts=float(count),
        meanActive=float(effort),
        meanWait=float(delay),
        firstAtTarget=first,
        guaranteed=reach == 0,
    )


def exact(value):
    require(
        type(value) in (int, float) and math.isfinite(value) and value >= 0, "Use finite nonnegative numbers"
    )
    return Fraction(str(value))


def middle(values):
    ordered = sorted(values)
    n = len(ordered)
    return (ordered[n // 2] + ordered[(n - 1) // 2]) / 2


def pace(clears, model, context, planned):
    """Learn one activity in one context, then replay each clear using strictly earlier ones."""
    require(isinstance(context, str) and context.strip(), "Name the context")
    names([clear["id"] for clear in clears])
    limits = {
        key: exact(model[key])
        for key in (
            "prior",
            "strength",
            "spread",
            "spreadStrength",
            "minFactor",
            "maxFactor",
            "minSpread",
            "maxSpread",
        )
    }
    require(limits["strength"] > 0 and limits["spreadStrength"] > 0, "Priors need positive strength")
    require(0 < limits["minFactor"] <= limits["prior"] <= limits["maxFactor"], "Prior outside its bounds")
    require(0 < limits["minSpread"] <= limits["spread"] <= limits["maxSpread"] < 1, "Invalid spread bounds")
    warmup = ticks(model["spreadAfter"])
    require(warmup >= 1, "Judge consistency after at least one clear")
    require(exact(planned) > 0, "Unknown baseline")

    def bound(value, low, high):
        return min(limits[high], max(limits[low], value))

    def fit(ratios):
        n = len(ratios)
        if not n:
            return limits["prior"], limits["spread"]
        center = middle(ratios)
        k = limits["strength"]
        factor = bound((k * limits["prior"] + n * center) / (k + n), "minFactor", "maxFactor")
        if n < warmup:
            return factor, limits["spread"]
        misses = sorted(abs(r - center) / center for r in ratios)
        usual = misses[(4 * n + 4) // 5 - 1]
        k = limits["spreadStrength"]
        return factor, bound((k * limits["spread"] + n * usual) / (k + n), "minSpread", "maxSpread")

    def window(baseline, ratios):
        factor, spread = fit(ratios)
        center = baseline * factor
        return center * (1 - spread), center, center * (1 + spread)

    used, skipped = [], {}
    for clear in clears:
        baseline, observed = exact(clear["baseline"]), exact(clear["observed"])
        require(baseline > 0, "Unknown baseline")
        net = observed - exact(clear.get("separate", 0))
        require(type(clear["finished"]) is bool, "State whether the clear finished")
        if clear.get("context") != context:
            skipped[clear["id"]] = "context"
        elif not clear["finished"]:
            skipped[clear["id"]] = "unfinished"
        elif net <= 0:
            skipped[clear["id"]] = "separate"
        else:
            used.append((ticks(clear["at"]), clear["id"], baseline, net))
    used.sort()
    inside = 0
    for at, _, baseline, net in used:
        # Clears recorded at the same moment cannot predict one another.
        low, _, high = window(baseline, [n / b for when, _, b, n in used if when < at])
        inside += low <= net <= high
    ratios = [n / b for _, _, b, n in used]
    factor, spread = fit(ratios)
    low, typical, high = window(exact(planned), ratios)
    return dict(
        used=[row[1] for row in used],
        skipped=skipped,
        factor=float(factor),
        spread=float(spread),
        low=float(low),
        typical=float(typical),
        high=float(high),
        checked=len(used),
        inside=inside,
    )


def evaluate(test):
    require(isinstance(test.get("unit"), str) and test["unit"].strip(), "Name the unit")
    require(sum(key in test for key in ("jobs", "trials", "clears")) == 1, "One calculation per case")
    if "jobs" in test:
        actual = schedule(test["jobs"])
    elif "trials" in test:
        actual = attempts(test["trials"], test.get("target", 0.9))
    else:
        actual = pace(test["clears"], test["model"], test["context"], test["planned"])
    expected = test["expect"]
    require(expected.keys() == actual.keys(), "Verify every returned quantity")
    for key, value in actual.items():
        match = expected[key] == value
        if type(value) is float:
            match = type(expected[key]) in (int, float) and math.isclose(value, expected[key], rel_tol=1e-9)
        elif type(value) is bool or type(value) is int:
            match = type(value) is type(expected[key]) and match
        require(match, f"{test['name']} differs on {key}. Computed {value!r}")


def exercise():
    a = dict(id="arrive", duration=3, uses=["player"])
    b = dict(id="process", duration=10, uses=[], after=["arrive"])
    c = dict(id="side", duration=6, uses=["player"], after=["arrive"])
    d = dict(id="pickup", duration=1, uses=["player"], after=["process", "side"], latestFinish=14)
    exact = dict(
        elapsed=14, busy={"player": 10}, finish=dict(arrive=3, process=13, side=9, pickup=14), missed=[]
    )
    evaluate(dict(name="overlap", jobs=[d, b, c, a], unit="min", expect=exact))
    require(schedule([a, b, c, dict(d, opens=17)])["missed"] == ["pickup"], "Unreported wait")
    require(schedule([])["elapsed"] == 0, "Empty itinerary")
    require(schedule([a, dict(a, id="other", uses=["partner"])])["elapsed"] == 3, "Parallel actors")
    trial = dict(chance=0.5, win=6, fail=4, retryWork=1, wait=8)
    evaluate(
        dict(
            name="two attempts",
            trials=[trial, trial],
            target=0.75,
            unit="min",
            expect=dict(
                chance=0.75, meanAttempts=1.5, meanActive=8, meanWait=4, firstAtTarget=2, guaranteed=False
            ),
        )
    )
    require(attempts([trial] * 3)["firstAtTarget"] is None, "Shortfall hidden")
    require(attempts([trial] * 4)["firstAtTarget"] == 4, "Conditional quantile")
    require(attempts([trial] * 100, 1)["firstAtTarget"] is None, "False guarantee")
    require(attempts([dict(trial, chance=0)])["chance"] == 0, "Impossible drop")
    impossible = dict(trial, chance=0)
    rare = dict(trial, chance=1e-18)
    require(attempts([impossible, rare], 1e-16)["firstAtTarget"] is None, "Tiny target treated as zero")
    require(attempts([rare], 1e-18)["chance"] == 1e-18, "Small probability lost")
    rising = [dict(trial, chance=p) for p in (0, 0.1, 0.2, 0.5)]
    require(attempts(rising, 0.28)["firstAtTarget"] == 3, "Conditional probabilities compounded incorrectly")
    require(attempts(rising, 0.2800000000000001)["firstAtTarget"] == 4, "Rounded threshold")
    require(attempts([trial, dict(trial, chance=1)], 1)["firstAtTarget"] == 2, "Guaranteed attempt")
    for bad in (
        lambda: schedule([a, a]),
        lambda: schedule([a, dict(a, id="other")]),
        lambda: schedule([dict(a, after=["arrive"])]),
        lambda: schedule([b]),
        lambda: schedule([dict(a, duration=-1)]),
        lambda: attempts([]),
        lambda: attempts([dict(trial, chance=None)]),
        lambda: attempts([dict(trial, chance=1.2)]),
    ):
        try:
            bad()
        except ValueError:
            continue
        raise ValueError("Accepted invalid time data")
    exercise_pace()
    print(
        "Timing checks passed for overlap, capacity, deadlines, conditional attempts, personal pace "
        "and invalid inputs."
    )


def exercise_pace():
    model = dict(
        prior=1,
        strength=4,
        spread=0.4,
        spreadStrength=6,
        spreadAfter=3,
        minFactor=0.45,
        maxFactor=2.5,
        minSpread=0.24,
        maxSpread=0.6,
    )
    first = [
        dict(id=name, at=at, context="boss, hard", baseline=10, observed=observed, finished=True)
        for name, at, observed in (("a", 1, 15), ("b", 2, 12), ("c", 3, 18))
    ]
    noise = [
        dict(first[0], id="easy", context="boss, easy", observed=5),
        dict(first[0], id="mixed", context="mixed", observed=40),
        dict(first[0], id="untagged", context=None, observed=40),
        dict(first[0], id="quit", finished=False, observed=60),
    ]

    def run(clears, planned=20, **changes):
        return pace(clears, dict(model, **changes), "boss, hard", planned)

    # First run. The documented prior and its full range, with no claim of accuracy.
    evaluate(
        dict(
            name="first run",
            clears=[],
            model=model,
            context="boss, hard",
            planned=20,
            unit="min",
            expect=dict(
                used=[], skipped={}, factor=1, spread=0.4, low=12, typical=20, high=28, checked=0, inside=0
            ),
        )
    )
    # Ratios 1.5, 1.2 and 1.8. Factor (4 + 3 * 1.5) / 7. Spread (6 * 0.4 + 3 * 0.2) / 9.
    evaluate(
        dict(
            name="three clears",
            clears=first + noise,
            model=model,
            context="boss, hard",
            planned=20,
            unit="min",
            expect=dict(
                used=["a", "b", "c"],
                skipped=dict(easy="context", mixed="context", untagged="context", quit="unfinished"),
                factor=17 / 14,
                spread=1 / 3,
                low=340 / 21,
                typical=170 / 7,
                high=680 / 21,
                checked=3,
                inside=1,
            ),
        )
    )
    require(run(first[::-1]) == run(first), "Input order changed the result")
    require(run([dict(c, at=1) for c in first])["inside"] == 1, "A batch predicted itself")
    require(
        run([dict(c, observed=c["observed"] + 7, separate=7) for c in first]) == run(first),
        "Separately charged time counted twice",
    )
    require(
        run([dict(first[0], separate=15)])["skipped"] == dict(a="separate"), "Learned from no activity time"
    )
    steady = [dict(first[0], id=str(i), at=i, observed=14) for i in range(100)]
    require(run(steady)["spread"] == 0.24, "Uncertainty disappeared")
    uneven = [dict(first[0], id=str(i), at=i, observed=(4, 30)[i % 2]) for i in range(20)]
    require(run(uneven)["spread"] == 0.6, "Erratic clears did not widen the range")
    require(run([dict(first[0], observed=900)])["factor"] == 2.5, "Unbounded outlier")
    require(run(first[:2])["spread"] == 0.4, "Judged consistency too early")
    for bad in (
        lambda: run([first[0], first[0]]),
        lambda: run([dict(first[0], baseline=0)]),
        lambda: run([dict(first[0], observed=-1)]),
        lambda: run([dict(first[0], finished="yes")]),
        lambda: run(first, planned=0),
        lambda: run(first, strength=0),
        lambda: run(first, maxSpread=1),
        lambda: run(first, spread=float("nan")),
        lambda: run(first, spreadAfter=0),
        lambda: pace(first, model, " ", 20),
    ):
        try:
            bad()
        except ValueError:
            continue
        raise ValueError("Accepted invalid pace data")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("cases", nargs="?", type=Path)
    path = parser.parse_args().cases
    try:
        exercise()
        if path:
            tests = json.loads(path.read_text(encoding="utf-8"))
            require(isinstance(tests, list) and tests, "Supply a nonempty case list")
            names([test["name"] for test in tests])
            for test in tests:
                evaluate(test)
            print(f"Verified {len(tests)} additional time cases.")
    except (KeyError, TypeError, ValueError, OSError, OverflowError, AttributeError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
