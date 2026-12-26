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
| Private data on a status page | Separate query with a fixed list of fields | A15 | The owner choosing a revealing public name |
| Exhausting the free allowance | Guard levels, atomic limits, low monitor cap | A18 | A flood of anonymous requests can use the daily Worker allowance |
| Alert spam or lost alerts | Unique event and channel, bounded retries, leases | A06, A14 | One duplicate after an unclear provider timeout |

To block a host, insert it into `target_blocks (host, reason, created_at)`. New setup and verification stop at once. Delete the monitor row as well if checks are already running.
