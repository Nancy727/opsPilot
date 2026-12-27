import { APPROVAL_TTL, redact, LIMITS } from '@opspilot/domain';
import { applyEdits, editFromHint, FIX_PROMPT, hunkOf, importTarget, isProtected, MAX_FILES, patchSchema, validatePatch, type Edit, type Hunk } from '@opspilot/domain/patch';
import type { Fix } from '@opspilot/contracts';
import { aiOptIn, runModel } from './ai';
import { appConfig, gh, installationToken, ProviderError, requireApp } from './github';
import { aiReady, type Ctx } from './env';
import { analysisOf, codeAccess, isFailed, listFolder, readSource, runRow, why, type Report, type RunRow } from './pipelines';
import { all, audit, conflict, HttpError, iso, newId, notFound, one, random, run, sha256 } from './util';
/** Code changes backed by the log. A change is only ever proposed as a draft pull request, never pushed to a shared branch. */
interface FileFix { path: string; blob: string; edits: Edit[] }
interface FixRow { id: string; owner_id: string; run_id: string; engine: 'rules' | 'ai'; title: string; rationale: string; repo: string; repo_id: string; branch: string; sha: string; files: string; hunks: string; state: Fix['state']; pr_url: string | null; pr_number: number | null; detail: string | null; version: number; created_at: number; pipeline: string }
const SEL = 'SELECT f.*, p.name AS pipeline FROM fixes f JOIN pipeline_runs p ON p.id=f.run_id';
export const fixDto = (f: FixRow): Fix => ({ id: f.id, runId: f.run_id, pipeline: f.pipeline, engine: f.engine, title: f.title, rationale: f.rationale, repo: f.repo, branch: f.branch, sha: f.sha, hunks: JSON.parse(f.hunks) as Hunk[], state: f.state, prUrl: f.pr_url, prNumber: f.pr_number, detail: f.detail, version: f.version, createdAt: iso(f.created_at) });
export const fixesFor = async (c: Ctx, runId: string) => (await all<FixRow>(c.db, `${SEL} WHERE f.run_id=? AND f.state<>'dismissed' ORDER BY f.created_at DESC LIMIT 5`, runId)).map(fixDto);
export const openFixes = async (c: Ctx, owner: string, limit = 20) => (await all<FixRow>(c.db, `${SEL} WHERE f.owner_id=? AND f.state IN ('draft','opening','opened','unknown','failed') ORDER BY f.state='draft' DESC, f.created_at DESC LIMIT ?`, owner, limit)).map(fixDto);
const getFix = async (c: Ctx, owner: string, id: string) => { const f = await one<FixRow>(c.db, `${SEL} WHERE f.id=? AND f.owner_id=?`, id, owner); if (!f) throw notFound(); return f; };
interface FixApp { external_id: string; repositories: string }
const fixApp = async (c: Ctx, owner: string, repoId: string) => { const a = await one<FixApp>(c.db, 'SELECT external_id, repositories FROM fix_apps WHERE owner_id=? AND revoked_at IS NULL', owner); return a && (JSON.parse(a.repositories) as { repoId: string }[]).some((r) => r.repoId === repoId) ? a : null; };
export async function prBlock(c: Ctx, owner: string, repoId: string | null) { return c.env.FIXES_ENABLED !== 'true' || !appConfig(c, 'github_fix') ? 'The operator has not turned on pull requests.' : !repoId || !(await fixApp(c, owner, repoId)) ? 'Connect “GitHub pull requests” for this repository first.' : null; }
export const fixBlock = (r: RunRow, analysed: boolean) => (!isFailed(r.conclusion) ? 'Only a failed run needs a fix.' : !analysed ? 'Analyse the failure first.' : !r.code_ref ? 'Link this pipeline to a connected GitHub repository first.' : !r.sha || !r.branch ? 'The commit or branch of this run is unknown.' : null);

export async function suggest(c: Ctx, owner: string, id: string): Promise<{ fix: Fix | null; reason: string | null }> {
  const r = await runRow(c, owner, id), a = await analysisOf(c, r), no = fixBlock(r, !!a); if (no || !a) throw conflict(no ?? 'Analyse the failure first.');
  const have = (await fixesFor(c, r.id)).find((f) => f.sha === r.sha && f.state !== 'failed'); if (have) return { fix: have, reason: null };
  try {
    const code = await codeAccess(c, owner, r.code_ref); if (!code) throw conflict('The GitHub connection for this repository is missing or was removed.'); const rep = JSON.parse(a.report) as Report, src = new Map<string, { text: string; blob: string }>();
    const load = async (p: string) => { if (src.has(p)) return src.get(p)!; if (src.size >= MAX_FILES || isProtected(p)) return null; const f = await readSource(c, code, p, r.sha!); if (f) src.set(p, f); return f; };
    // First, corrections the compiler or linter printed itself.
    const edits: Edit[] = [], notes: string[] = [];
    for (const h of rep.hints) { const f = await load(h.path); if (!f) continue; const t = h.kind === 'import' ? importTarget(h.path, h.from) : null, e = editFromHint(h, f.text, t ? await listFolder(c, code, t.dir, r.sha!) : []); if (!e || edits.some((x) => x.path === e.path && x.startLine === e.startLine)) continue; edits.push(e); notes.push(h.kind === 'rename' ? `The tool suggested “${h.to}” in place of “${h.from}”.` : h.kind === 'const' ? `The linter asked for const for “${h.from}”.` : `The file name differs from “${h.from}” only in letter case, which matters on Linux.`); }
    if (edits.length) return { fix: await save(c, owner, r, code.repo, 'rules', edits, src, [...new Set(notes)].join(' ')), reason: null };
    if (!aiReady(c.env) || !(await aiOptIn(c, owner))) return { fix: null, reason: rep.hints.length ? 'The log contains a suggestion, but the source line no longer matches it, so no change was made.' : `The log does not contain a correction that can be applied safely. ${aiReady(c.env) ? 'Turn on AI in Settings to ask for a suggestion.' : 'Read the analysis for what to change.'}` };
    for (const l of rep.locations.filter((x) => x.confirmed === 'confirmed').slice(0, 2)) await load(l.path); if (!src.size) return { fix: null, reason: 'No source file named in the log could be confirmed at this commit, so there is nothing to base a change on.' };
    const files = [...src].map(([path, f]) => { const at = rep.locations.find((l) => l.path === path)?.line ?? 1, lines = f.text.split('\n'), from = Math.max(0, at - 26); return { path, firstLine: from + 1, content: lines.slice(from, at + 25).join('\n') }; });
    if (files.some((f) => redact(f.content).found.length)) return { fix: null, reason: 'The source near this error seems to contain a secret, so it was not sent to the AI service.' };
    const m = await runModel(c, owner, true, FIX_PROMPT, JSON.stringify({ log: a.excerpt.slice(0, 2500), files }).slice(0, LIMITS.aiInputChars + 4000), 700, patchSchema([...src.keys()])); if (!m.text) return { fix: null, reason: m.reason ?? 'AI is not available.' };
    const p = validatePatch(m.text, new Map([...src].map(([k, v]) => [k, v.text]))); return p ? { fix: await save(c, owner, r, code.repo, 'ai', p.edits, src, p.rationale), reason: null } : { fix: null, reason: 'The AI answer was not a small, exact change to the files in the log, so it was discarded.' };
  } catch (e) { if (e instanceof ProviderError) throw new HttpError(503, 'dependency_unavailable', `${why(e)} Nothing was changed.`); throw e; }
}
async function save(c: Ctx, owner: string, r: RunRow, repo: string, engine: 'rules' | 'ai', edits: Edit[], src: Map<string, { text: string; blob: string }>, rationale: string): Promise<Fix> {
  const files: FileFix[] = [...new Set(edits.map((e) => e.path))].map((path) => ({ path, blob: src.get(path)!.blob, edits: edits.filter((e) => e.path === path) })), hunks = edits.map((e) => hunkOf(src.get(e.path)!.text, e));
  if (redact(JSON.stringify(hunks)).found.length) throw conflict('The lines around this change seem to contain a secret, so the change was not stored. Fix it in your editor.');
  const id = newId(), title = `Fix ${r.name} failure in ${files[0]!.path}`.slice(0, 120);
  await run(c.db, "INSERT INTO fixes (id,owner_id,run_id,engine,title,rationale,repo,repo_id,branch,sha,files,hunks,state,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,'draft',?,?)", id, owner, r.id, engine, title, rationale, repo, r.repo_id, r.branch, r.sha, JSON.stringify(files), JSON.stringify(hunks), c.now, c.now); return fixDto(await getFix(c, owner, id));
}
export async function prepare(c: Ctx, owner: string, id: string, version: number) {
  const f = await getFix(c, owner, id), no = await prBlock(c, owner, f.repo_id); if (no) throw conflict(no); const token = random(32), exp = c.now + APPROVAL_TTL;
  if (!(await run(c.db, "UPDATE fixes SET approval_hash=?, expires_at=?, version=version+1, updated_at=? WHERE id=? AND state='draft' AND version=?", await sha256(token), exp, c.now, id, version))) throw conflict(); return { fix: fixDto(await getFix(c, owner, id)), approvalToken: token, expiresAt: iso(exp) };
}
export async function dismiss(c: Ctx, owner: string, id: string, version: number) { await getFix(c, owner, id); if (!(await run(c.db, "UPDATE fixes SET state='dismissed', approval_hash=NULL, version=version+1, updated_at=? WHERE id=? AND state IN ('draft','failed','unknown') AND version=?", c.now, id, version))) throw conflict('An open pull request is closed in GitHub, not here.'); return fixDto(await getFix(c, owner, id)); }
export async function openPr(c: Ctx, owner: string, id: string, token: string, version: number): Promise<Fix> {
  const f = await getFix(c, owner, id), no = await prBlock(c, owner, f.repo_id); if (no) throw conflict(no); requireApp(c, 'github_fix'); const app = (await fixApp(c, owner, f.repo_id))!;
  // One atomic claim, so a double click opens one pull request.
  if (!(await run(c.db, "UPDATE fixes SET state='opening', approval_hash=NULL, version=version+1, updated_at=? WHERE id=? AND owner_id=? AND state='draft' AND version=? AND approval_hash=? AND expires_at>?", c.now, id, owner, version, await sha256(token), c.now))) throw conflict('This approval expired, was already used or no longer matches the change.');
  const end = async (state: Fix['state'], detail: string | null, url: string | null = null, n: number | null = null) => { await c.db.batch([c.db.prepare('UPDATE fixes SET state=?, detail=?, pr_url=?, pr_number=?, version=version+1, updated_at=? WHERE id=?').bind(state, detail, url, n, c.now, id), audit(c.db, owner, owner, 'fix.open_pr', id, state, c.now)]); return fixDto(await getFix(c, owner, id)); };
  const base = `/repos/${f.repo}`, name = `opspilot/fix-${id.replace(/[^A-Za-z0-9]/g, '').slice(0, 12).toLowerCase()}`; let sent = false;
  try {
    const t = await installationToken(c, 'github_fix', app.external_id, [f.repo_id]), access = { token: t, repo: f.repo }, head = (await gh<{ commit: { sha: string; commit: { tree: { sha: string } } } }>(c, `${base}/branches/${encodeURIComponent(f.branch)}`, t)).data.commit, tree: { path: string; mode: string; type: string; content: string }[] = [];
    for (const x of JSON.parse(f.files) as FileFix[]) { const now = await readSource(c, access, x.path, head.sha), next = now && now.blob === x.blob ? applyEdits(now.text, x.edits) : null; if (next === null || isProtected(x.path)) return await end('failed', `${x.path} changed on ${f.branch} after this was suggested. Nothing was sent. Analyse the newest run instead.`); tree.push({ path: x.path, mode: '100644', type: 'blob', content: next }); }
    const nt = (await gh<{ sha: string }>(c, `${base}/git/trees`, t, { method: 'POST', body: { base_tree: head.commit.tree.sha, tree } })).data.sha, cm = (await gh<{ sha: string }>(c, `${base}/git/commits`, t, { method: 'POST', body: { message: f.title, tree: nt, parents: [head.sha] } })).data.sha;
    await gh(c, `${base}/git/refs`, t, { method: 'POST', body: { ref: `refs/heads/${name}`, sha: cm } }); sent = true;
    const body = [f.rationale, '', `Suggested by OpsPilot (${f.engine === 'ai' ? 'AI' : 'from the tool’s own message'}) after a failed run of ${f.pipeline} at ${f.sha.slice(0, 7)}.`, '', '**This change has not been tested.** Wait for the checks on this pull request and review it before merging.', '', `${c.env.APP_ORIGIN.split(',')[0]}/app/pipelines/${f.run_id}`].join('\n');
    const pr = (await gh<{ html_url: string; number: number; draft: boolean }>(c, `${base}/pulls`, t, { method: 'POST', body: { title: f.title, head: name, base: f.branch, body, draft: true, maintainer_can_modify: true } })).data;
    return await end('opened', null, /^https:\/\/github\.com\//.test(pr.html_url) ? pr.html_url : null, pr.number);
  } catch (e) { if (!(e instanceof ProviderError)) { await end('unknown', 'Something went wrong while opening the pull request. Check GitHub.'); throw e; } return e.ambiguous ? end('unknown', `GitHub did not confirm. Look for the branch ${name} before trying again.`) : end('failed', sent ? `The branch ${name} was created, but GitHub refused the draft pull request (HTTP ${e.status}). Private repositories on the free plan do not support drafts.` : `GitHub refused the change (HTTP ${e.status}). Nothing was opened.`); }
}
