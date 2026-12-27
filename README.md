# OpsPilot

**AI that reads a failed build, finds the runbook that fits, and explains the cause from evidence you can check.**

**[Try the AI live](https://opspilot.nancy727.workers.dev/ai)** · [Replay an incident](https://opspilot.nancy727.workers.dev/demo) · No sign-in needed

[![The live AI page explaining a full disk, with the runbook it cited](docs/screenshots/try-the-ai-live.jpg)](https://opspilot.nancy727.workers.dev/ai)

OpsPilot watches pipelines, containers, metrics and uptime. When something breaks, two trained models, semantic search and a language model turn raw logs into a cited explanation, a suggested fix and proof of recovery. It runs on free plans.

## How the AI works

```mermaid
flowchart LR
  L[Failure log] --> R[Remove secrets<br/>find the error]
  R --> C[Failure model<br/>9 kinds]
  R --> S[Hybrid search<br/>words + embeddings]
  K[(Runbooks and<br/>past failures)] --> S
  C --> P[Language model<br/>JSON schema]
  S --> P
  P --> V{Evidence<br/>checks}
  V -- pass --> A[Cited answer]
  V -- fail --> F[Rules answer]
  T[Response times] --> M[Slowdown model] --> I[Incident]
  I --> S
```

| Part | How it is built | Result on data it had not seen |
| --- | --- | --- |
| **Failure model** | Logistic regression on words, word pairs and stems. 637 real logs from 31 tools. Under 25 KB, runs in the browser and at the edge | 71% right. 88% on the 45% of logs where it is confident. Guessing gets 16% |
| **Retrieval (RAG)** | MiniLM or BGE embeddings, IDF-weighted words and error signatures, scored together | Right runbook in the top 3 for 93% of questions. Words alone: 41% |
| **Slowdown model** | 60 gradient-boosted trees on the last 60 response times | 223 of 247 simulated slowdowns. A fixed threshold: 157. On real server recordings, 12 of 24 against 8 |
| **Language model** | Llama 3.3 70B on Workers AI, or any Ollama model on your own computer | Live, the 70B model answers in about 2 to 4 seconds. In testing, 83% of answers from a 0.6B model passed the evidence checks |

The method, data and limits are in [ml/README.md](ml/README.md). Every number can be reproduced.

## Engineering decisions worth a look

- **The model is never the source of a fact.** Its output format only allows evidence IDs that exist. Answers with an unknown source or a new number are discarded, and rules answer instead.
- **Tested on unseen tools, not just unseen rows.** Whole tools are left out of training, so the score cannot come from memorising pytest.
- **Same model, two languages.** Models train in Python and run in TypeScript. Shared test cases fail the build if the two ever disagree.
- **Actions need a person.** Reruns and draft pull requests use one-time approvals, separate GitHub Apps with minimal permissions, and are sent at most once.
- **A bounded bill.** AI units are reserved before each call and stop below the free daily allowance.

## Stack

TypeScript, React 19, Three.js, Hono, Cloudflare Workers, D1 and Workers AI. Python and scikit-learn for training. Zod contracts are shared by both sides and generate the OpenAPI file. 189 unit, 77 integration and 16 browser tests, including accessibility checks.

## Run it

```
corepack enable
pnpm install --frozen-lockfile
pnpm dev
```

On Windows, double-click `start-opspilot.cmd`. For a demo with real Docker, Prometheus, Grafana and Jenkins that you can break yourself, see [Development](docs/DEVELOPMENT.md).

## Limits

- The failure model is weakest on configuration and permission problems. Below its confidence level it says so.
- The runbook questions were written for this project, so 93% is a measure of this test, not of every team's documents.
- The live site has no GitHub sign-in yet, and live GitHub Apps have not been tested. [IMPLEMENTATION.md](IMPLEMENTATION.md) lists what is and is not verified.

## More

[Architecture](docs/ARCHITECTURE.md) · [Threat model](docs/THREAT_MODEL.md) · [Deployment](docs/DEPLOYMENT.md) · [Provider setup](docs/PROVIDERS.md) · [API contract](docs/openapi.json) · [Security](SECURITY.md)

The Manrope font is used under the SIL Open Font License 1.1.
