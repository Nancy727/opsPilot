"""Trains the failure-type model that runs in the Worker. It reads a log and names the kind of failure.

The examples in logs/failures.json are real tool output (see logs/collect.py). Scores come from errors the
model has never seen: a fold leaves whole scenarios out, and a second score leaves whole tools out.
"""
import json
import re
import warnings
from collections import Counter
from pathlib import Path
import numpy as np
from sklearn.linear_model import LogisticRegression

warnings.filterwarnings("ignore", category=FutureWarning)
HERE = Path(__file__).parent
LABELS = ["access", "code", "config", "crash", "dependency", "lint", "network", "resources", "test"]
NOISE = ["Installing dependencies", "added 214 packages in 9s", "Using cache from previous run", "Started by an SCM change", "Checking out Revision", "[Pipeline] sh", "Uploading artifacts", "Post job cleanup.", "Running with 2 workers", "Build started", "info 12 tasks queued", "Finished: FAILURE", "Process completed with exit code 1", "script returned exit code 1", "npm error A complete log of this run can be found in the log file"]


HOT = re.compile(r"error|fail|cannot|not found|denied|refused|unable|missing|no such|exception|panic|fatal|expected|invalid|unexpected|undefined|unknown|timed? ?out|memory|space|assert|warning|must|unused|required|✖|not ok|traceback|resolve|unauthor|forbidden|exceeded", re.I)


def tokens(text):
    """Words, word pairs and word stems from the lines that talk about a problem. CamelCase is split and numbers become 0.
    Mirrored in packages/domain/src/classify.ts."""
    lines = text.split("\n")[:400]; lines = [l for l in lines if HOT.search(l)][:40] or lines; out = set()
    for line in lines:
        ws = [w.lower() for w in re.findall(r"[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+", line[:400])]; ws = ["0" if w.isdigit() else w for w in ws if len(w) < 25]
        out.update(ws); out.update(f"{a} {b}" for a, b in zip(ws, ws[1:])); out.update(w[:5] + "*" for w in ws if len(w) > 5)
    return out


def vocabulary(sets, tools, size=1800):
    """A term is kept only when at least two different tools print it, so tool names and one tool's phrasing cannot dominate."""
    n, by = Counter(), {}
    for s, t in zip(sets, tools):
        for w in s: n[w] += 1; by.setdefault(w, set()).add(t)
    return [w for w, k in n.most_common() if len(by[w]) >= 2 and k >= 4][:size]


def matrix(sets, vocab):
    at = {w: i for i, w in enumerate(vocab)}; x = np.zeros((len(sets), len(vocab)))
    for r, s in enumerate(sets):
        hit = [at[w] for w in s if w in at]
        if hit: x[r, hit] = 1 / np.sqrt(len(hit))
    return x


def dirty(text, r):
    """Surrounds an example with ordinary CI lines, as a real log would."""
    pick = lambda: [NOISE[i] for i in r.integers(0, len(NOISE), r.integers(0, 6))]
    return "\n".join([*pick(), text, *pick()])


def fit(sets, y, tools, vocab):
    n = Counter(zip(y, tools)); per = Counter(l for l, _ in n)
    # Every tool counts equally inside its label, however many examples it produced.
    w = np.array([1 / (n[(a, t)] * per[a]) for a, t in zip(y, tools)]); return LogisticRegression(C=30, max_iter=3000).fit(matrix(sets, vocab), y, sample_weight=w / w.mean())


def main():
    rows = json.loads((HERE / "logs/failures.json").read_text()); r = np.random.default_rng(5); y = np.array([x["label"] for x in rows]); tools = np.array([x["tool"] for x in rows]); clean = [tokens(x["text"]) for x in rows]; noisy = [tokens(dirty(x["text"], r)) for x in rows]
    def held_out(group):
        pred, conf = np.empty(len(rows), object), np.zeros(len(rows))
        for t in sorted(set(group)):
            te = group == t; tr = np.flatnonzero(~te); s = [clean[i] for i in tr] + [noisy[i] for i in tr]; g = np.r_[tools[tr], tools[tr]]; v = vocabulary(s, g); m = fit(s, np.r_[y[tr], y[tr]], g, v); p = m.predict_proba(matrix([noisy[i] for i in np.flatnonzero(te)], v)); pred[te] = m.classes_[p.argmax(1)]; conf[te] = p.max(1)
        return pred, conf
    names = sorted(set(tools)); up, uc = held_out(tools); uk = up == y
    # In use, the tool is usually familiar and the exact error is not. Folds of whole scenarios measure that.
    scen = np.array([x["scenario"] for x in rows]) % 24; pred, conf = held_out(scen); ok = pred == y; table = []
    for c in (0, .3, .4, .5, .6, .7, .8): k = conf >= c; j = uc >= c; table.append(dict(level=c, answers=round(float(k.mean()), 3), correct=round(float(ok[k].mean()), 3), new_tool_answers=round(float(j.mean()), 3), new_tool_correct=round(float(uk[j].mean()), 3)))
    level = next(t["level"] for t in table if t["correct"] >= .85) if any(t["correct"] >= .85 for t in table) else .8
    per = {l: dict(examples=int((y == l).sum()), recall=round(float(ok[y == l].mean()), 3), precision=round(float(ok[pred == l].mean()), 3) if (pred == l).any() else None) for l in LABELS}
    wrong = Counter(f"{a} read as {b}" for a, b in zip(y[~ok], pred[~ok])).most_common(8)
    s, g = clean + noisy, np.r_[tools, tools]; v = vocabulary(s, g); m = fit(s, np.r_[y, y], g, v); scale = float(np.abs(m.coef_).max()) / 127; q = np.round(m.coef_ / scale).astype(int)
    keep = np.abs(q).max(0) >= 6; v = [w for w, k in zip(v, keep) if k]; q = q[:, keep]
    model = dict(version="failure-1", labels=list(m.classes_), scale=round(scale, 6), bias=[round(float(b), 4) for b in m.intercept_], level=level, terms=v, weights=["".join(chr(65 + ((n + 128) >> 4)) + chr(65 + ((n + 128) & 15)) for n in row.tolist()) for row in q])
    (HERE.parent / "packages/domain/src/failure.model.json").write_text(json.dumps(model, separators=(",", ":")) + "\n")
    def run(text):
        x = matrix([tokens(text)], v)[0]; z = q @ x * scale + m.intercept_; e = np.exp(z - z.max()); return e / e.sum()
    cases = [dict(text=rows[i]["text"][:1500], label=str(m.classes_[run(rows[i]["text"][:1500]).argmax()]), probability=round(float(run(rows[i]["text"][:1500]).max()), 4)) for i in r.choice(len(rows), 12, replace=False)]
    (HERE / "failures.parity.json").write_text(json.dumps(cases) + "\n")
    out = dict(model="logistic regression on words and word pairs", examples=len(rows), tools=len(names), test="every error scored by a model that never saw that kind of error", accuracy=round(float(ok.mean()), 3), accuracy_on_tools_never_seen=round(float(uk.mean()), 3), macro_recall=round(float(np.mean([p["recall"] for p in per.values()])), 3), guess_baseline=round(max(Counter(y).values()) / len(y), 3), by_confidence=table, level=level, by_label=per, common_mistakes=wrong, terms=len(v))
    (HERE / "failures.results.json").write_text(json.dumps(out, indent=2) + "\n"); print(json.dumps(out, indent=1))


if __name__ == "__main__": main()
