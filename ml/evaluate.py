"""Offline comparison of the live detection rule with Isolation Forest. Synthetic data only. Never run from cron.

Both methods see the same chronological test window. The forest is trained on earlier data only.
Labels mark slots inside an injected, sustained slowdown. Isolated spikes are labelled normal.
"""
import json
from pathlib import Path
import numpy as np
from sklearn.ensemble import IsolationForest

PER_DAY, DAYS, TRAIN_DAYS = 288, 14, 7
HERE = Path(__file__).parent


def threshold(history):
    xs = np.asarray(history[-60:], float)
    if len(xs) < 30:
        return 2000.0
    m = float(np.median(xs)); d = float(np.median(np.abs(xs - m)))
    return max(1.8 * m, m + 3.5 * 1.4826 * d, m + 250)


def make(seed, kind):
    r = np.random.default_rng(seed); n = PER_DAY * DAYS; t = np.arange(n)
    base = {"steady": 180, "daily": 260, "noisy": 420, "cold": 220}[kind]
    x = base * np.exp(r.normal(0, {"steady": .06, "daily": .10, "noisy": .30, "cold": .10}[kind], n))
    if kind == "daily": x *= 1 + .35 * np.sin(2 * np.pi * t / PER_DAY)
    x[r.random(n) < .004] *= r.uniform(4, 9)
    if kind == "cold": x[r.random(n) < .03] += r.uniform(1500, 4000)
    y = np.zeros(n, bool); at = PER_DAY * TRAIN_DAYS + 60
    while at < n - 60:
        length = int(r.integers(5, 25)); factor = float(r.choice([1.6, 2.2, 3.5, 6.0]))
        x[at:at + length] *= factor; y[at:at + length] = True; at += length + int(r.integers(120, 420))
    return x, y


def consecutive(flags, k=3):
    out = np.zeros(len(flags), bool); run = 0
    for i, f in enumerate(flags):
        run = run + 1 if f else 0; out[i] = run >= k
    return out


def features(x):
    logs = np.log(x); prev = np.concatenate([[logs[0]], logs[:-1]])
    med = np.array([np.median(logs[max(0, i - 60):i]) if i else logs[0] for i in range(len(x))])
    return np.column_stack([logs, logs - prev, logs - med])


def score(alert, y):
    """Slot precision and recall, false alarm onsets per day and median delay in checks."""
    # An alarm needs three checks, so the first two slots of each episode cannot count as missed.
    s = y.copy(); starts = np.flatnonzero(y & ~np.concatenate([[False], y[:-1]]))
    for a in starts: s[a:a + 2] = False
    tp = int((alert & y).sum()); fp = int((alert & ~y).sum()); fn = int((~alert & s).sum())
    onset = alert & ~np.concatenate([[False], alert[:-1]]); delays, caught = [], 0
    for a in starts:
        e = a
        while e < len(y) and y[e]: e += 1
        hit = np.flatnonzero(alert[a:e])
        if len(hit): caught += 1; delays.append(int(hit[0]))
    return dict(tp=tp, fp=fp, fn=fn, false_onsets=int((onset & ~y).sum()), days=len(y) / PER_DAY, episodes=len(starts), caught=caught, delays=delays)


def summarise(rows):
    tp, fp, fn = (sum(r[k] for r in rows) for k in ("tp", "fp", "fn")); p = tp / (tp + fp) if tp + fp else 0; q = tp / (tp + fn) if tp + fn else 0
    d = [x for r in rows for x in r["delays"]]
    return dict(precision=round(p, 3), recall=round(q, 3), f1=round(2 * p * q / (p + q), 3) if p + q else 0, false_alarms_per_day=round(sum(r["false_onsets"] for r in rows) / sum(r["days"] for r in rows), 3), median_delay_checks=float(np.median(d)) if d else None, episodes=sum(r["episodes"] for r in rows), episodes_caught=sum(r["caught"] for r in rows))


def main():
    res = {}
    cut = PER_DAY * TRAIN_DAYS
    for kind in ("steady", "daily", "noisy", "cold"):
        rule, forest = [], []
        for seed in range(5):
            x, y = make(100 + seed, kind)
            flags = np.array([x[i] > threshold(x[max(0, i - 60):i]) for i in range(cut, len(x))]); rule.append(score(consecutive(flags), y[cut:]))
            f = features(x); m = IsolationForest(n_estimators=200, contamination=.01, random_state=seed).fit(f[:cut])
            # Fast outliers are not a problem, so only slow ones count.
            slow = f[cut:, 2] > 0; forest.append(score(consecutive((m.predict(f[cut:]) == -1) & slow), y[cut:]))
        res[kind] = dict(rule=summarise(rule), isolation_forest=summarise(forest), _r=rule, _f=forest)
    total = dict(rule=summarise([r for k in res.values() for r in k["_r"]]), isolation_forest=summarise([r for k in res.values() for r in k["_f"]]))
    for k in res.values(): k.pop("_r"); k.pop("_f")
    out = dict(data="synthetic", seeds=5, test_days_per_series=DAYS - TRAIN_DAYS, by_shape=res, total=total)
    (HERE / "results.json").write_text(json.dumps(out, indent=2) + "\n")
    # Golden cases keep the TypeScript rule and this copy identical.
    r = np.random.default_rng(7); cases = [[250.0] * 40, [250.0] * 29, [round(float(v), 3) for v in r.normal(300, 40, 60)], [round(float(v), 3) for v in np.concatenate([r.normal(200, 5, 40), r.normal(900, 50, 40)])]]
    (HERE / "parity.json").write_text(json.dumps([dict(history=c, threshold=threshold(c)) for c in cases]) + "\n")
    print(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
