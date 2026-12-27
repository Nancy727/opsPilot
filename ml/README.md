# Models, search and language model

Everything here can be repeated. The numbers come from the result files next to each script.

| Part | Runs in | What it does | Score on data it never saw |
| --- | --- | --- | --- |
| Slowdown model | The Worker, on every check | Finds lasting slowdowns under the fixed threshold | 223 of 247 slowdowns. The threshold alone finds 157 |
| Failure model | The Worker, on every failure log | Names the kind of failure | 71% right. When it is confident (45% of logs), 88% |
| Search | The Worker, with an embedding model | Finds runbooks and past failures | Right runbook in the top three for 93% of questions. Words alone: 41% |
| Language model | Ollama or Workers AI | Explains failures and answers in Copilot | See below |

The first two need no account and no network. Search works on words alone until an embedding model is connected.

## Slowdown model

`latency.py` trains 60 small decision trees on 120 simulated services. The live rule stays. The model adds a warning when three checks in a row look slow, the rise is at least 80 ms, and the same time yesterday was not just as slow.

| Test | Threshold rule | Model |
| --- | --- | --- |
| Simulated slowdowns found | 157 of 247 | 223 of 247 |
| False alarms a day, simulated | 0.004 | 0.045 |
| Real server incidents found (Numenta Anomaly Benchmark) | 8 of 24 | 12 of 24 |
| Alarms outside the labelled windows, a day | 1.062 | 0.886 |

The real recordings are mostly CPU and traffic, not response times, so both methods raise many alarms there. The yesterday check was added after the first test showed false alarms on daily patterns, and the final scores use fresh services.

## Failure model

`logs/collect.py` breaks 110 small projects in different ways and runs real tools on them, such as tsc, pytest, cargo, npm, Docker and curl. That gives 637 genuine failure logs in nine kinds. `failures.py` trains a word model on them.

Guessing the most common kind is right 16% of the time. On tools the model has never seen, it is right 69%. Configuration, permission and resource problems are the weakest. Below its confidence level the app says “Not clear”. A rule that recognises the exact error always comes first.

## Search

`rag/cases.json` has 20 runbooks and 55 questions, written for this test and mostly in other words than the runbook uses. Half chose the settings and the other half gave the score. Of 12 unrelated questions, none got an answer. Before December 2026 the search found 4% of these, because nearly every word had to match.

The embedding model in the test is all-MiniLM-L6-v2, the same one Ollama calls `all-minilm`. Workers AI uses bge-small, which has not been tested here.

## Language model

`llm.ts` sends real failure logs through a running OpsPilot and counts the answers that pass its checks: valid form, only real evidence cited, and no number that the evidence does not contain. With Qwen3-0.6B Q4, on two CPU cores, 83% of analyses and 83% of Copilot answers passed on 12 failures. The rest fell back to rules. OpsPilot suggests the larger `qwen2.5:3b` on your computer, which has not been measured here.

Passing the checks does not prove an answer is right. Small models sometimes state a cause badly, which is why every answer shows its sources.

## Run it

```
python -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python latency.py path/to/NAB
.venv/bin/python logs/collect.py logs/failures.json
.venv/bin/python failures.py
```

With OpsPilot and Ollama running, `pnpm ai:test` checks search and the language model on your own computer.

## The earlier comparison

`evaluate.py` compared the rule with Isolation Forest. The forest was not clearly better (F1 0.747 against 0.727), so it was never used. `parity.json`, `slowdown.parity.json` and `failures.parity.json` hold shared cases that keep the Python and TypeScript versions identical.
