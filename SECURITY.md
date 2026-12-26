# Security

Report a problem privately to the operator of the deployment. Before inviting users, the operator must replace this line with a working contact and set `ABUSE_CONTACT`.

## Controls

- **Sign-in:** GitHub OAuth with state, PKCE S256 and no scope. The callback is bound to the starting browser by a `__Host-` cookie. The app receives a single-use handoff in the URL fragment, valid for 60 seconds and useless without a verifier held in that tab. Sessions last 8 hours and only their hash is stored.
- **Targets:** exactly one label under vercel.app, onrender.com or netlify.app. The owner must serve a random proof file before any other path is requested. Redirects are never followed, bodies are read up to 16 KiB, and nothing from a body is stored.
- **Ownership:** every query uses the signed-in owner. Composite foreign keys stop cross-owner links in the database. Missing and foreign records return the same 404.
- **Secrets:** alert destinations are encrypted with AES-256-GCM from WebCrypto, with the channel ID authenticated. GitHub tokens are short-lived, limited to one repository and never stored.
- **Webhooks:** signatures are checked over the raw body before parsing. The delivery receipt commits together with its effects.
- **Retries:** one operation exists, rerunning failed jobs. It needs an operator allowlist entry, a fresh sign-in, a single-use approval and a recheck just before the call. A timeout is never retried.
- **AI:** off by default. Output must be strict JSON that cites supplied evidence. Facts are replaced with stored text, and invented numbers are dropped.
- **Browser:** no inline scripts, no raw HTML rendering, no third-party requests and no service worker.

## Accepted trade-offs

- `style-src` allows inline styles because the dialog and chart libraries need them. Scripts stay strict.
- The session token is in `sessionStorage`, so a script injection could read it. The script policy is the main defence.
- Read and anonymous limits are counted in memory for each Worker isolate, so they are approximate. Limits on changes, verification and AI are exact because they use D1.
- Redaction uses known patterns. Unusual secrets can pass through, and every screen that uses it says so.
- `DATA_ENCRYPTION_KEY` has a stored version number but no automatic rotation. To rotate it, ask owners to add their channels again.

This release had a self-review and automated tests. It has not had an independent security review.
