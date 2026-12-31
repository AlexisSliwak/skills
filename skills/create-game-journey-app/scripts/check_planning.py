#!/usr/bin/env python3
"""Check an independent ledger of interacting rules, time budgets and decisions."""
import argparse
import copy
import json
import math
import re
from pathlib import Path

ASPECTS = set("presence identity mechanics sources resources access risks evidence goals routing timing presentation".split())
ROOT = Path(__file__).resolve().parents[1]


def require(ok, message):
    if not ok:
        raise ValueError(message)


def text(v):
    return isinstance(v, str) and v.strip() != ""


def explained(v):
    return text(v) and not re.fullmatch(r"(?:todo|tbd|fixme|\.{3}|…|\?+)[.:]?", v.strip(), re.I)


def fields(row, allowed, label):
    require(isinstance(row, dict), f"Expected an object for {label}")
    extra = set(row).difference(allowed.split(), {"metadata"})
    require(not extra, f"Unsupported {label} field {sorted(extra)}")


def comparable(value):
    """JSON number spellings are equivalent, but false and zero are distinct."""
    if isinstance(value, dict):
        return {k: comparable(v) for k, v in value.items()}
    if isinstance(value, list):
        return [comparable(v) for v in value]
    if type(value) is bool:
        return ("boolean", value)
    if type(value) in (int, float):
        require(math.isfinite(value), "Nonfinite prediction")
    return value


def unique(items, scope):
    require(isinstance(items, list) and all(text(i) for i in items)
            and len(set(items)) == len(items), f"Expected distinct names in {scope}")
    return set(items)


def pairs(items):
    result = {}
    for key, value in items:
        require(key not in result, f"Duplicate key {key}")
        result[key] = value
    return result


def index(rows, label):
    require(isinstance(rows, list) and all(isinstance(r, dict) for r in rows), f"Missing or invalid {label}")
    names = [r["id"] for r in rows]
    unique(names, label)
    return dict(zip(names, rows))


def component(row, aspects):
    name = row["id"]
    fields(row, "id basis axes outputs audit cases", f"component {name}")
    require(explained(row["basis"]), f"Missing basis in {name}")
    axes, outputs = row["axes"], row["outputs"]
    require(isinstance(axes, dict) and axes and isinstance(outputs, dict) and outputs, f"Empty {name}")
    require(isinstance(row["audit"], dict) and set(row["audit"]) == set(axes), f"Missing axis review in {name}")
    width = 1
    for key, values in axes.items():
        # An edition-aware catalog can initially ship on a single platform.
        # Ordinary selectable settings still need a choice.
        minimum = 1 if key == "platform" else 2
        require(text(key) and len(unique(values, name)) >= minimum, f"Invalid axis in {name}")
        width *= len(values)
    require(width <= 4096, f"Split independent components or supply a domain-specific proof for {name}")
    facets = {}
    for field, tags in outputs.items():
        facets[field] = unique(tags, field)
        require(text(field) and facets[field] and facets[field] <= aspects, f"Invalid facet in {field}")
    seen, actual = set(), {}
    require(isinstance(row["cases"], list), f"Expected a case list in {name}")
    for case in row["cases"]:
        fields(case, "at expect excluded", f"case in {name}")
        at = case["at"]
        require(isinstance(at, dict) and set(at) == set(axes)
                and all(at[k] in axes[k] for k in axes), f"Invalid case in {name}")
        key = tuple(at[k] for k in axes)
        require(key not in seen, f"Duplicate row in {name} {key}")
        seen.add(key)
        if "excluded" in case:
            require(explained(case["excluded"]) and "expect" not in case, f"Unsupported case in {name}")
            continue
        values = case["expect"]
        require(isinstance(values, dict) and set(values) == set(outputs), f"Missing predictions for {name} {key}")
        actual[key] = comparable(values)
    require(len(seen) == width and actual, f"Missing legal or excluded rows in {name}")
    for pos, (axis, values) in enumerate(axes.items()):
        require({k[pos] for k in actual} == set(values), f"Unreachable option in {name}.{axis}")
        audit = row["audit"][axis]
        fields(audit, "varies fixed unknown outside note fallback", f"axis {name}.{axis}")
        require(explained(audit["note"]), f"Explain the scope of {name}.{axis}")
        classifications = ("varies", "fixed", "unknown", "outside")
        tags = [k for group in classifications for k in unique(audit.get(group, []), f"{name}.{axis}.{group}")]
        require(unique(tags, axis) == aspects, f"Review every aspect once in {name}.{axis}")
        if audit.get("unknown") or "fallback" in audit:
            require(explained(audit.get("fallback")), f"Explain how unresolved {axis} facts are withheld")
        changed, reference = set(), {}
        for k, output in actual.items():
            other = k[:pos] + k[pos+1:]
            prior = reference.setdefault(other, output)
            for field, tags in facets.items():
                if output[field] != prior[field]:
                    changed.update(tags)
        expected = set(audit.get("varies", []))
        require(changed == expected, f"Missing or contradictory contrasts for {name}.{axis} {sorted(expected ^ changed)}")
    return len(actual), width - len(actual)


def check(data):
    fields(data, "version scope extraAspects components clocks decisions omitted walkthroughs strategies", "planning")
    require(type(data["version"]) is int and data["version"] == 1 and explained(data["scope"]),
            "Invalid planning version or scope")
    extra = unique(data.get("extraAspects", []), "additional aspects")
    require(not extra & ASPECTS, "Duplicate built-in aspect")
    components = index(data["components"], "components")
    models = index(data["clocks"], "clocks")
    choices = index(data["decisions"], "decisions")
    omitted = data.get("omitted", {})
    sections = {"components", "clocks", "decisions"}
    require(isinstance(omitted, dict) and set(omitted) <= sections, "Invalid omitted planning section")
    for section in sections:
        if data[section]:
            require(section not in omitted, f"Cannot omit populated {section}")
        else:
            require(explained(omitted.get(section)), f"Explain absence of {section}")
    cases = denied = 0
    for group in components.values():
        ok, excluded = component(group, ASPECTS | extra)
        cases += ok
        denied += excluded
    for model in models.values():
        fields(model, "id unit start end included excluded basis validation", "clock")
        for key in ("unit", "start", "end", "included", "excluded", "basis", "validation"):
            require(explained(model[key]), f"Describe {key} for {model['id']}")
    # The runtime compares these to the actual projected steps at each edit.
    walks = data.get("walkthroughs", [])
    require(isinstance(walks, list), "Expected a list of walkthroughs")
    for walk in walks:
        require(isinstance(walk, dict) and isinstance(walk.get("checkpoints"), list), "Invalid walkthroughs")
        for checkpoint in walk["checkpoints"]:
            require(isinstance(checkpoint, dict), "Invalid walkthrough checkpoint")
            if "accessCounts" in checkpoint:
                counts = checkpoint["accessCounts"]
                require(isinstance(counts, dict) and counts, "Expected a nonempty access count map")
                for key, gate in counts.items():
                    require(text(key), "Expected a step ID for the access count")
                    if gate is None:
                        continue
                    require(isinstance(gate, dict) and set(gate) == {"choices", "minimum", "confirmed"},
                            f"Invalid access count for {key}")
                    members = unique(gate["choices"], f"access count on {key}")
                    # A smaller edition can leave fewer options than the requirement.
                    require(key not in members and type(gate["minimum"]) is int and gate["minimum"] > 0
                            and type(gate["confirmed"]) is int and 0 <= gate["confirmed"] <= len(members),
                            f"Invalid access count for {key}")
            if "minutes" in checkpoint:
                times = checkpoint["minutes"]
                require(isinstance(times, dict) and times, "Expected a nonempty minutes map")
                for key, value in times.items():
                    require(text(key) and (value is None or (
                        type(value) in (int, float) and math.isfinite(value) and value > 0
                    )), f"Invalid checkpoint minutes for {key}")
                    require(value is None or models, "Timed actions need a planning clock")
    for d in choices.values():
        fields(d, "id options criteria clock untimed applies consequence recovery evidence", "decision")
        require(len(unique(d["options"], d["id"])) >= 2, f"No choice in {d['id']}")
        for key in ("applies", "consequence", "recovery", "evidence"):
            require(explained(d[key]), f"Missing {key} for {d['id']}")
        require(d["clock"] in models or (d["clock"] is None and explained(d.get("untimed"))),
                f"Unknown clock for {d['id']}")
        require(isinstance(d["criteria"], dict) and d["criteria"], f"Missing comparison in {d['id']}")
        for key, criterion in d["criteria"].items():
            require(isinstance(criterion, list) and len(criterion) == 3, f"Invalid criterion {key}")
            low, high, direction = criterion
            require(text(key) and direction in ("min", "max")
                    and all(type(v) in (float, int) and math.isfinite(v) for v in (low, high))
                    and low < high, f"Invalid criterion {key}")
    def label(count, name):
        return f"{count} {name}" + ("" if count == 1 else "s")

    return ", ".join((label(cases, "legal context"), f"{denied} excluded",
                      label(len(models), "clock"), label(len(choices), "decision")))


def exercise(data):
    # Only the bundled fictional matrix has this shape. A generated project
    # can replace every axis, activity, clock and comparison.
    edits = [
        lambda d: d.update(version=True),
        lambda d: d.update(omitted={"decisons": "Not needed."}),
        lambda d: d.update(omitted={"clocks": "Not timed."}),
        lambda d: d["components"][0].update(basis="TBD"),
        lambda d: d["components"][0].update(when={"difficulty": "expert"}),
        lambda d: d["components"][0]["cases"][0].update(unless="water"),
        lambda d: d["components"][0]["audit"]["difficulty"].update(unknown={}),
        lambda d: d["clocks"][0].update(starts="earlier"),
        lambda d: d["decisions"][0].update(exceptOn="dry"),
        lambda d: d.update(walkthroughs=[{"checkpoints": [{"minutes": {"west": False}}]}]),
        lambda d: d.update(walkthroughs=[{"checkpoints": [{"minutes": {"west": 0}}]}]),
        lambda d: d.update(walkthroughs=[{"checkpoints": [{"minutes": {}}]}]),
        lambda d: d.update(walkthroughs=[{"checkpoints": [{"accessCounts": {}}]}]),
        lambda d: d.update(walkthroughs=[{"checkpoints": [{"accessCounts": {
            "claim": {"choices": ["a", "a"], "minimum": 2, "confirmed": 1}}}]}]),
        lambda d: d.update(walkthroughs=[{"checkpoints": [{"accessCounts": {
            "claim": {"choices": ["a"], "minimum": True, "confirmed": 0}}}]}]),
        lambda d: d.update(walkthroughs=[{"checkpoints": [{"accessCounts": {
            "claim": {"choices": ["a"], "minimum": 1, "confirmed": 2}}}]}]),
        lambda d: d["components"][0]["cases"].pop(),
        lambda d: d["components"][0]["cases"].append(d["components"][0]["cases"][0]),
        lambda d: d["components"][0]["cases"][0]["expect"].pop("price"),
        lambda d: d["components"][0]["cases"][0]["at"].update(water="missing"),
        lambda d: d["components"][0]["cases"][0].update(excluded="test"),
        lambda d: d["components"][0]["audit"].pop("difficulty"),
        lambda d: d["components"][0]["audit"]["difficulty"]["fixed"].pop(),
        lambda d: d["components"][0]["audit"]["water"]["varies"].append("risks"),
        lambda d: d["components"][0]["cases"][0]["expect"].update(strength=99),
        lambda d: d["clocks"][0].update(start=""),
        lambda d: d["decisions"][0].update(recovery=""),
        lambda d: d["decisions"][0].update(clock="missing"),
        lambda d: d["decisions"][0]["criteria"].update(coins=[12, 0, "min"]),
        lambda d: d["decisions"][0]["options"].append("trade"),
    ]
    for mutation in edits:
        broken = copy.deepcopy(data)
        mutation(broken)
        try:
            check(broken)
        except ValueError:
            continue
        raise ValueError("Accepted a damaged planning ledger")
    # The runtime has one JSON numeric type. A spelling difference cannot
    # establish an effect, but a boolean must remain distinct from a number.
    tiny = {"version": 1, "scope": "印", "components": [], "clocks": [], "decisions": [],
            "omitted": {"components": "Fixed card.", "clocks": "No timer.", "decisions": "One result."}}
    check(tiny)
    check({**tiny, "walkthroughs": [{"checkpoints": [{"accessCounts": {
        "claim": {"choices": ["印"], "minimum": 2, "confirmed": 1}, "start": None}}]}]})
    tiny["omitted"].pop("components")
    sample = {"id": "明暗", "basis": "Two printings.", "axes": {"印刷": ["旧", "新"]},
              "outputs": {"印": ["identity"]},
              "cases": [{"at": {"印刷": "旧"}, "expect": {"印": [1, {"a": 0}]}},
                        {"at": {"印刷": "新"}, "expect": {"印": [1.0, {"a": -0.0}]}}],
              "audit": {"印刷": {"fixed": sorted(ASPECTS), "note": "The result is identical."}}}
    tiny["components"].append(sample)
    check(tiny)
    single = copy.deepcopy(sample)
    single.update(axes={"platform": ["館"]}, audit={"platform": sample["audit"]["印刷"]},
                  cases=[{"at": {"platform": "館"}, "expect": {"印": "公開分"}}])
    check({**tiny, "components": [single]})
    sample["cases"][1]["expect"]["印"] = [True, {"a": 0}]
    sample["audit"]["印刷"].update(varies=["identity"], fixed=sorted(ASPECTS - {"identity"}))
    check(tiny)
    print(f"Rejected {len(edits)} damaged planning ledgers.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ledger", nargs="?", type=Path)
    args = parser.parse_args()
    example = ROOT / "assets/local/data/planning.json"
    demo = args.ledger is None and example.is_file()
    path = args.ledger or (example if demo else ROOT / "data/planning.json")
    try:
        data = json.loads(path.read_text(encoding="utf-8"), object_pairs_hook=pairs)
        print("Planning ledger verified.", check(data))
        if demo:
            exercise(data)
    except (KeyError, TypeError, ValueError, OSError, OverflowError) as exc:
        parser.error(f"{path}: {exc}")


if __name__ == "__main__":
    main()
