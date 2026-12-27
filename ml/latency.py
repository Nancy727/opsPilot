"""Trains the slowdown model that runs in the Worker, and measures it against the threshold rule.

Training data is simulated. Testing uses unseen simulated services, shapes that were never trained on, and real
server recordings from the Numenta Anomaly Benchmark (pass its folder as the first argument).
Usage: python latency.py path/to/NAB
"""
import csv
import json
import sys
from pathlib import Path
import numpy as np
from sklearn.ensemble import GradientBoostingClassifier
from evaluate import PER_DAY, consecutive, make, score, summarise, threshold

HERE = Path(__file__).parent
NAMES = ["over_median", "over_median_scaled", "over_quarter", "previous", "before_previous", "recent_mean", "spread", "share_above", "log_level"]


def feats(hist, x):
    """`hist` holds the preceding successful checks, oldest first. Mirrored in packages/domain/src/slowdown.ts."""
    h = np.log(np.maximum(np.asarray(hist[-60:], float), 1)); v = np.log(max(float(x), 1)); s = np.sort(h); n = len(h)
    med = s[n // 2] if n % 2 else (s[n // 2 - 1] + s[n // 2]) / 2; d = np.sort(np.abs(h - med)); mad = d[n // 2] if n % 2 else (d[n // 2 - 1] + d[n // 2]) / 2
    return [v - med, (v - med) / (1.4826 * mad + .05), v - s[n // 4], h[-1] - med, h[-2] - med, float(np.mean(h[-6:])) - med, mad, float(np.mean(h > v)), v]


def table(x, y, start):
    return np.array([feats(x[max(0, i - 60):i], x[i]) for i in range(start, len(x))]), y[start:]


def random_service(seed, days=4):
    """Services with random level, noise, daily swing, spikes, cold starts, drift and sustained slowdowns."""
    r = np.random.default_rng(seed); n = PER_DAY * days; t = np.arange(n)
    noise = r.uniform(.03, .32); x = r.uniform(40, 1500) * np.exp(r.normal(0, noise, n)) * (1 + r.uniform(0, .45) * np.sin(2 * np.pi * (t / PER_DAY + r.random())))
    if r.random() < .3: x *= np.exp(np.cumsum(r.normal(0, .004, n)))
    s = r.random(n) < r.uniform(0, .02); x[s] *= r.uniform(1.8, 9, s.sum())
    if r.random() < .3: c = r.random(n) < r.uniform(.01, .05); x[c] += r.uniform(800, 5000, c.sum())
    y = np.zeros(n, bool); at = int(r.integers(70, 200))
    while at < n - 40:
        k = int(r.integers(4, 30)); x[at:at + k] *= np.exp(r.uniform(np.log(1.4), np.log(7))); y[at:at + k] = True; at += k + int(r.integers(90, 400))
    return x, y


def unseen_shape(seed, kind, days=7):
    r = np.random.default_rng(seed); n = PER_DAY * days; t = np.arange(n); x = 240 * np.exp(r.normal(0, .08, n))
    if kind == "two_regions": far = r.random(n) < .5; x[far] *= 1.6
    if kind == "office_hours": x *= 1 + .5 * ((t % PER_DAY) > PER_DAY * .37) * ((t % PER_DAY) < PER_DAY * .75)
    if kind == "heavy_tail": x = 200 + 60 * r.pareto(2.2, n)
    y = np.zeros(n, bool); at = 200
    while at < n - 60:
        k = int(r.integers(5, 25)); x[at:at + k] *= float(r.choice([1.6, 2.2, 3.5, 6])); y[at:at + k] = True; at += k + int(r.integers(120, 420))
    return x, y


def usual(x, start):
    """True where the check is about as slow as the same time yesterday, or less than 80 ms over the median. Neither is called a slowdown."""
    out = []
    for i in range(start, len(x)):
        if x[i] < np.median(x[max(0, i - 60):i]) + 80: out.append(True); continue
        y = x[i - PER_DAY - 3:i - PER_DAY + 4] if i >= PER_DAY + 3 else []; out.append(len(y) >= 5 and x[i] <= 1.35 * float(np.median(y)))
    return np.array(out)


def rule_flags(x, start): return np.array([x[i] > threshold(x[max(0, i - 60):i]) for i in range(start, len(x))])


def nab(folder):
    """Real recordings where a rise is the problem. A detection counts when an alarm falls inside Numenta's labelled window."""
    win = json.loads((folder / "labels/combined_windows.json").read_text()); out = []
    for name in ("realKnownCause/ec2_request_latency_system_failure.csv", "realAWSCloudwatch/ec2_cpu_utilization_24ae8d.csv", "realAWSCloudwatch/ec2_cpu_utilization_53ea38.csv", "realAWSCloudwatch/ec2_cpu_utilization_5f5533.csv", "realAWSCloudwatch/ec2_cpu_utilization_77c1ca.csv", "realAWSCloudwatch/ec2_cpu_utilization_825cc2.csv", "realAWSCloudwatch/ec2_cpu_utilization_ac20cd.csv", "realAWSCloudwatch/ec2_cpu_utilization_fe7f93.csv", "realAWSCloudwatch/rds_cpu_utilization_cc0c53.csv", "realAWSCloudwatch/rds_cpu_utilization_e47b3b.csv", "realAWSCloudwatch/elb_request_count_8c0756.csv", "realAWSCloudwatch/ec2_network_in_257a54.csv", "realAWSCloudwatch/ec2_network_in_5abac7.csv"):
        rows = list(csv.DictReader((folder / "data" / name).open())); v = np.array([float(r["value"]) for r in rows]); v = v / max(np.median(v), 1e-9) * 250
        ts = [r["timestamp"] for r in rows]; out.append((name.split("/")[1][:-4], v, [(a[:19], b[:19]) for a, b in win[name]], ts))
    return out


def main():
    Xs, Ys = zip(*(table(*random_service(s), 60) for s in range(120))); X, Y = np.vstack(Xs), np.concatenate(Ys)
    m = GradientBoostingClassifier(n_estimators=60, max_depth=3, learning_rate=.2, subsample=.6, min_samples_leaf=60, random_state=1).fit(X, Y)
    # The alarm level is chosen on separate services: the lowest level with at most one false alarm in about 150 days.
    val = [(table(*random_service(s), 60)) for s in range(1000, 1040)]; pv = [np.where(usual(random_service(s)[0], 60), 0, m.predict_proba(a)[:, 1]) for s, (a, _) in zip(range(1000, 1040), val)]; level = .95
    for c in np.arange(.3, .96, .05):
        r = summarise([score(consecutive(p >= c), y) for p, (_, y) in zip(pv, val)])
        if r["false_alarms_per_day"] <= .007: level = round(float(c), 2); break
    res = {}; every = {"rule": [], "model": []}
    def run(label, series, start):
        a, b = [], []
        for x, y in series:
            f, yy = table(x, y, start); a.append(score(consecutive(rule_flags(x, start)), yy)); b.append(score(consecutive((m.predict_proba(f)[:, 1] >= level) & ~usual(x, start)), yy))
        every["rule"] += a; every["model"] += b; res[label] = dict(rule=summarise(a), model=summarise(b))
    for kind in ("steady", "daily", "noisy", "cold"): run(kind, [make(900 + s, kind) for s in range(5)], PER_DAY * 7)
    for kind in ("two_regions", "office_hours", "heavy_tail"): run(kind + " (never trained on)", [unseen_shape(900 + s, kind) for s in range(5)], 60)
    total = dict(rule=summarise(every["rule"]), model=summarise(every["model"])); real = None
    if len(sys.argv) > 1:
        real = []; tot = {k: dict(windows=0, caught=0, false_alarms=0, days=0.) for k in ("rule", "model")}
        for name, v, wins, ts in nab(Path(sys.argv[1])):
            f = np.array([feats(v[max(0, i - 60):i], v[i]) for i in range(60, len(v))]); al = dict(rule=consecutive(rule_flags(v, 60)), model=consecutive((m.predict_proba(f)[:, 1] >= level) & ~usual(v, 60))); t = ts[60:]; row = dict(series=name, windows=len(wins))
            for k, a in al.items():
                on = [t[i] for i in np.flatnonzero(a & ~np.concatenate([[False], a[:-1]]))]; caught = sum(any(p <= o <= q for o in on) for p, q in wins); false = sum(not any(p <= o <= q for p, q in wins) for o in on)
                row[k] = dict(caught=caught, false_alarms=false); tot[k]["windows"] += len(wins); tot[k]["caught"] += caught; tot[k]["false_alarms"] += false; tot[k]["days"] += len(t) / PER_DAY
            real.append(row)
        for k in tot.values(): k["days"] = round(k["days"], 1); k["false_alarms_per_day"] = round(k["false_alarms"] / k["days"], 3)
        real = dict(source="Numenta Anomaly Benchmark, 13 real server recordings", total=tot, series=real)
    init = float(np.log(Y.mean() / (1 - Y.mean()))); trees = []
    for est in m.estimators_[:, 0]:
        t = est.tree_; trees.append([[int(t.feature[i]), round(float(t.threshold[i]), 5), int(t.children_left[i]), int(t.children_right[i])] if t.children_left[i] >= 0 else round(float(t.value[i][0][0]) * m.learning_rate, 5) for i in range(t.node_count)])
    def small(row):
        z = init
        for t in trees:
            i = 0
            while isinstance(t[i], list): i = t[i][2] if np.float32(row[t[i][0]]) <= t[i][1] else t[i][3]
            z += t[i]
        return 1 / (1 + np.exp(-z))
    sample = np.random.default_rng(3).choice(len(X), 300, replace=False); gap = max(abs(small(X[i]) - m.predict_proba(X[i:i + 1])[0, 1]) for i in sample); assert gap < .002, gap
    cases = []; x, _ = random_service(77)
    for i in range(70, 1100, 25): h = [round(float(v), 1) for v in x[i - 60:i]]; v = round(float(x[i]), 1); cases.append(dict(history=h, latency=v, probability=round(small(feats(h, v)), 5)))
    model = dict(version="slowdown-1", features=NAMES, init=round(init, 5), level=level, trees=trees)
    (HERE.parent / "packages/domain/src/slowdown.model.json").write_text(json.dumps(model, separators=(",", ":")) + "\n"); (HERE / "slowdown.parity.json").write_text(json.dumps(cases) + "\n")
    out = dict(model="gradient boosting, 60 trees of depth 3", trained_on="120 simulated services", level=level, simulated=res, simulated_total=total, real=real, importance={n: round(float(v), 3) for n, v in sorted(zip(NAMES, m.feature_importances_), key=lambda z: -z[1])})
    (HERE / "slowdown.results.json").write_text(json.dumps(out, indent=2) + "\n"); print(json.dumps(out, indent=1))


if __name__ == "__main__": main()
