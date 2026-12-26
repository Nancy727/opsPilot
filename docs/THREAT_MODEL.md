# Threat model

| Threat | Control | Test | What remains |
| --- | --- | --- | --- |
| Using the probe to reach internal or third-party hosts | Host suffix policy, proof file, no redirects, no query or port | A04 | The provider controls DNS for these hosts |
| Pointing checks at someone else's service | Proof on that exact host, weekly renewal, attempt limits, operator blocklist | A04 | A former owner of a released subdomain, for up to a week |
| Reading another owner's data | Owner in every query, composite foreign keys, identical 404 | A09 | A future query that forgets the owner |
| Stolen or replayed sign-in | State, PKCE, bound cookie, single-use handoff, short expiry | A03 | Malware or extensions in the browser |
| Forged webhook | HMAC over the raw body, delivery receipt | A11 | A leaked webhook secret |
| Unwanted workflow run | Allowlisted commit, fresh sign-in, single-use approval, final recheck, unique execution index | A12, A13 | The reviewed workflow itself being unsafe |
| Prompt injection from logs or runbooks | No tools, strict output, evidence membership, trusted fact text | A10 | Misleading wording in a hypothesis, which is labelled unconfirmed |
| Secrets in saved text | Redaction before preview and again on the server, explicit confirmation | A02, A10 | Unknown secret formats |
| Reaching private Jenkins, Docker or Prometheus servers through OpsPilot | OpsPilot never connects to them. A connector pushes data out, over HTTPS | `connector.test.ts` | Someone who controls the machine running the connector |
| Stolen connector or Grafana token | Stored as a hash, one purpose each, rate limited, revoked at once | `devops.test.ts` | False builds, containers or alerts until it is revoked. It cannot read anything |
| Unwanted Jenkins build | Fresh sign-in, single-use approval, sent at most once, and a list of allowed jobs kept on your machine | `devops.test.ts`, `connector.test.ts` | A listed job that deploys |
| Secrets in build logs | Redacted in the connector and again on arrival, only 6 KB kept, whole logs discarded | `devops.test.ts` | Unknown secret formats |
| A log address that points elsewhere | Only GitHub's storage hosts are followed, and the token is not sent there | `devops.test.ts` | GitHub changing its hosts, which stops logs until the list is updated |
| Harmful or wrong code change | Exact edits to files named in the log, protected paths refused, a separate app, single-use approval, drafts only, file rechecked first | `devops.test.ts` | A wrong change that looks right. It is marked untested and needs review |
| Invented causes or numbers | Source lines checked in the repository, citations checked, unknown numbers rejected, rules as fallback | `devops.test.ts` | Misleading wording that uses real facts |
| Private data on a status page | Separate query with a fixed list of fields | A15 | The owner choosing a revealing public name |
| Exhausting the free allowance | Guard levels, atomic limits, low monitor cap | A18 | A flood of anonymous requests can use the daily Worker allowance |
| Alert spam or lost alerts | Unique event and channel, bounded retries, leases | A06, A14 | One duplicate after an unclear provider timeout |

To block a host, insert it into `target_blocks (host, reason, created_at)`. New setup and verification stop at once. Delete the monitor row as well if checks are already running.
