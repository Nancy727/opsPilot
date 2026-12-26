import { parseDocument, visit, isAlias, LineCounter } from 'yaml';
import { redact } from './redact';
import type { Analysis, Finding } from './analyse';

export type ConfigKind = 'package.json' | 'requirements.txt' | 'Dockerfile' | 'render.yaml' | 'workflow' | 'vercel.json' | '.env.example';
export const CONFIG_KINDS: ConfigKind[] = ['package.json', 'requirements.txt', 'Dockerfile', 'render.yaml', 'workflow', 'vercel.json', '.env.example'];
export function detectKind(name: string): ConfigKind | 'forbidden' | null {
  const b = name.split(/[\\/]/).pop()!.toLowerCase();
  if (b === '.env.example' || b === '.env.sample' || b === '.env.template') return '.env.example';
  if (b === '.env' || b.startsWith('.env.') || b.endsWith('.env')) return 'forbidden';
  if (b === 'package.json' || b === 'vercel.json' || b === 'requirements.txt') return b;
  if (b === 'dockerfile' || b.startsWith('dockerfile.')) return 'Dockerfile';
  if (b === 'render.yaml' || b === 'render.yml') return 'render.yaml';
  if (b.endsWith('.yml') || b.endsWith('.yaml')) return 'workflow';
  return null;
}
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

export function analyseConfig(kind: ConfigKind, input: string, siblings: Partial<Record<ConfigKind, string>> = {}): Analysis {
  const { text, found } = redact(input);
  const src = input.split(/\r\n|\n|\r/);
  const findings: Finding[] = [];
  const lineOf = (needle: string | RegExp) => { const i = src.findIndex((l) => typeof needle === 'string' ? l.includes(needle) : needle.test(l)); return i < 0 ? 1 : i + 1; };
  const add = (signature: string, title: string, lines: number[], explanation: string, fix: string, verification = 'Run the build or validation command for this file from a clean checkout.') =>
    findings.push({ signature, category: kind, title, lines, explanation, checks: ['Review the referenced lines.'], fix, verification });

  const json = (): Obj | null => {
    try { const v: unknown = JSON.parse(input); if (isObj(v)) return v; add('config_shape', 'Top level must be an object', [1], 'The file parsed but is not a JSON object.', 'Wrap the settings in an object.'); }
    catch (e) {
      const msg = (e as Error).message, pos = /position (\d+)/.exec(msg), ln = /line (\d+)/.exec(msg);
      const line = ln ? Number(ln[1]) : pos ? input.slice(0, Number(pos[1])).split('\n').length : src.length;
      add('config_syntax', 'JSON syntax error', [line], 'The file is not valid JSON. Comments and trailing commas are not allowed.', 'Correct the syntax at or just before this line.');
    }
    return null;
  };
  const yaml = (): Obj | null => {
    const lc = new LineCounter();
    const doc = parseDocument(input, { lineCounter: lc, strict: true, uniqueKeys: true, version: '1.2', schema: 'core', customTags: [], logLevel: 'silent' });
    let rejected = false;
    visit(doc, { Node(_k, node) {
      const at = lc.linePos(node.range?.[0] ?? 0).line;
      if (isAlias(node) || (node as { anchor?: string }).anchor) { rejected = true; add('yaml_alias', 'YAML aliases and anchors are not accepted', [at], 'Aliases can expand without bound, so this reader refuses them.', 'Write the values out for this check.'); return visit.BREAK; }
      const tag = (node as { tag?: string }).tag;
      if (tag && !tag.startsWith('tag:yaml.org,2002:')) { rejected = true; add('yaml_tag', 'Custom YAML tags are not accepted', [at], 'Custom tags are not evaluated here.', 'Remove the tag for this check.'); return visit.BREAK; }
      return undefined;
    } });
    const badTag = [...doc.errors, ...doc.warnings].find((e) => e.code === 'TAG_RESOLVE_FAILED');
    if (!rejected && badTag) { rejected = true; add('yaml_tag', 'Custom YAML tags are not accepted', [badTag.linePos?.[0].line ?? 1], 'Custom tags are not evaluated here.', 'Remove the tag for this check.'); }
    if (rejected) return null;
    for (const e of [...doc.errors, ...doc.warnings].slice(0, 5)) add('config_syntax', 'YAML syntax error', [e.linePos?.[0].line ?? 1], e.message.split('\n')[0]!.slice(0, 200), 'Correct the indentation or syntax at this line.');
    if (doc.errors.length) return null;
    const v: unknown = doc.toJS({ maxAliasCount: 0 });
    if (isObj(v)) return v;
    add('config_shape', 'Top level must be a mapping', [1], 'The file parsed but holds no mapping.', 'Add the expected top-level keys.');
    return null;
  };
  const siblingScripts = (): Obj | null => { try { const p: unknown = JSON.parse(siblings['package.json'] ?? ''); return isObj(p) && isObj(p.scripts) ? p.scripts : isObj(p) ? {} : null; } catch { return null; } };
  const checkScript = (command: string, line: number, scripts: Obj | null) => {
    if (!scripts) return;
    for (const m of command.matchAll(/\b(?:npm run|pnpm run|yarn run)\s+([\w:.-]+)/g)) if (!(m[1]! in scripts)) add('missing_script', `Script “${m[1]}” is not defined`, [line], `This command runs “${m[1]}”, which package.json does not define.`, 'Add the script or correct its name.');
  };

  if (kind === 'package.json') {
    const p = json();
    if (p) {
      const scripts = isObj(p.scripts) ? p.scripts : {};
      for (const [k, v] of Object.entries(scripts)) if (typeof v === 'string') checkScript(v, lineOf(`"${k}"`), scripts);
      if (!scripts.start && !scripts.build) add('no_entry_script', 'No build or start script', [lineOf('"scripts"')], 'Most hosts look for build or start.', 'Add the script your host will run.');
      const deps = isObj(p.dependencies) ? p.dependencies : {}, dev = isObj(p.devDependencies) ? p.devDependencies : {};
      for (const d of Object.keys(deps)) if (d in dev) add('duplicate_dependency', `“${d}” is listed twice`, [lineOf(`"${d}"`)], 'It is in both dependencies and devDependencies.', 'Keep it in one place.');
      for (const [d, v] of Object.entries({ ...deps, ...dev })) if (v === '*' || v === 'latest') add('unpinned', `“${d}” is not pinned`, [lineOf(`"${d}"`)], `The version “${String(v)}” can change between builds.`, 'Use a bounded version and commit the lockfile.');
    }
  } else if (kind === 'vercel.json') {
    const p = json();
    if (p) {
      if (typeof p.buildCommand === 'string') checkScript(p.buildCommand, lineOf('buildCommand'), siblingScripts());
      if (p.routes && (p.rewrites || p.redirects || p.headers)) add('vercel_routes_conflict', 'routes cannot be combined with newer routing keys', [lineOf('"routes"')], 'Vercel rejects routes together with rewrites, redirects or headers.', 'Move the rules into the newer keys.');
      if (p.builds) add('vercel_builds', 'Legacy builds key', [lineOf('"builds"')], 'This key turns off project build settings.', 'Prefer buildCommand and outputDirectory.');
    }
  } else if (kind === 'render.yaml') {
    const p = yaml();
    if (p) {
      const services = Array.isArray(p.services) ? p.services.filter(isObj) : [];
      if (!services.length && !p.databases) add('render_empty', 'No services defined', [1], 'The blueprint has no services list.', 'Add at least one service.');
      for (const s of services) {
        const at = lineOf(typeof s.name === 'string' ? s.name : 'type');
        for (const k of ['type', 'name']) if (!s[k]) add('render_missing', `A service has no ${k}`, [at], `Each service needs “${k}”.`, `Add “${k}”.`);
        for (const k of ['buildCommand', 'startCommand']) if (typeof s[k] === 'string') checkScript(s[k] as string, lineOf(k), siblingScripts());
        const env = Array.isArray(s.envVars) ? s.envVars.filter(isObj) : [], port = env.find((e) => e.key === 'PORT')?.value, start = typeof s.startCommand === 'string' ? /(?:--port|-p)[ =](\d{2,5})/.exec(s.startCommand)?.[1] : undefined;
        if (port && start && String(port) !== start) add('port_conflict', 'Conflicting ports', [lineOf('PORT'), lineOf('startCommand')], `PORT is ${String(port)} but the start command uses ${start}.`, 'Read the port from PORT in the start command.');
      }
    }
  } else if (kind === 'workflow') {
    const p = yaml();
    if (p) {
      if (!('on' in p) && !('true' in p)) add('workflow_trigger', 'Workflow has no trigger', [1], 'A workflow needs an “on” key.', 'Add the events that should start it.');
      const jobs = isObj(p.jobs) ? p.jobs : {};
      if (!Object.keys(jobs).length) add('workflow_jobs', 'Workflow has no jobs', [1], 'A workflow needs at least one job.', 'Add a job with runs-on and steps.');
      for (const [id, j] of Object.entries(jobs)) {
        if (!isObj(j)) continue;
        if (!j['runs-on'] && !j.uses) add('workflow_runner', `Job “${id}” has no runner`, [lineOf(id + ':')], 'Each job needs runs-on, or uses for a reusable workflow.', 'Add runs-on.');
        for (const need of ([] as unknown[]).concat(j.needs ?? [])) if (typeof need === 'string' && !(need in jobs)) add('workflow_needs', `Job “${id}” needs a missing job`, [lineOf('needs')], `“${need}” is not defined.`, 'Correct the job name.');
        for (const st of Array.isArray(j.steps) ? j.steps.filter(isObj) : []) {
          if (typeof st.run === 'string') checkScript(st.run, lineOf(st.run.split('\n')[0]!), siblingScripts());
          if (typeof st.run === 'string' && /\$\{\{\s*github\.event\.(?:issue|pull_request|comment|head_commit)[^}]*(?:title|body|message|ref)/.test(st.run)) add('workflow_injection', 'Untrusted text used in a shell step', [lineOf(/github\.event\./)], 'Event text is placed directly into a shell command and could run code.', 'Pass it through an environment variable and quote it.');
        }
      }
    }
  } else if (kind === 'Dockerfile') {
    const ins = src.map((l, i) => ({ n: i + 1, m: /^\s*([A-Za-z]+)\s+(.*)$/.exec(l) })).filter((x) => x.m && !src[x.n - 1]!.trim().startsWith('#')).map((x) => ({ n: x.n, op: x.m![1]!.toUpperCase(), arg: x.m![2]! }));
    const first = ins.find((x) => x.op !== 'ARG');
    if (first?.op !== 'FROM') add('docker_from', 'Dockerfile must start with FROM', [first?.n ?? 1], 'Only ARG, comments and directives can come before FROM.', 'Begin with a pinned base image.');
    for (const f of ins.filter((x) => x.op === 'FROM')) if (/^\S+:latest\b/.test(f.arg) || (/^[\w./-]+(?:\s+as\s+\w+)?$/i.test(f.arg) && !/^scratch\b/.test(f.arg) && !ins.some((x) => x.op === 'FROM' && new RegExp(`\\sas\\s+${f.arg.split(/\s/)[0]!.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}$`, 'i').test(x.arg)))) add('docker_unpinned', 'Base image is not pinned', [f.n], 'The image can change between builds.', 'Use a specific tag or digest.');
    const exposed = ins.filter((x) => x.op === 'EXPOSE'), envPort = ins.find((x) => x.op === 'ENV' && /\bPORT[= ]\s*["']?(\d+)/.test(x.arg));
    const pv = envPort && /\bPORT[= ]\s*["']?(\d+)/.exec(envPort.arg)![1];
    if (pv && exposed.length && !exposed.some((e) => e.arg.split(/\s+/).some((p) => p.split('/')[0] === pv))) add('port_conflict', 'Conflicting ports', [envPort!.n, exposed[0]!.n], `PORT is ${pv} but EXPOSE lists ${exposed.map((e) => e.arg).join(', ')}.`, 'Use one port in both places.');
    const cmds = ins.filter((x) => x.op === 'CMD'); if (cmds.length > 1 && ins.filter((x) => x.op === 'FROM').length === 1) add('docker_cmd', 'More than one CMD', cmds.map((c) => c.n), 'Only the last CMD takes effect.', 'Keep one CMD.');
    for (const c of ins.filter((x) => x.op === 'RUN' || x.op === 'CMD')) checkScript(c.arg.replace(/[[\]",]+/g, ' ').replace(/\s+/g, ' '), c.n, siblingScripts());
  } else if (kind === 'requirements.txt') {
    const seen = new Map<string, number>();
    src.forEach((raw, i) => {
      const l = raw.replace(/(^|\s)#.*$/, '').trim(); if (!l || l.startsWith('-')) return;
      const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[\w,\s.-]+\])?\s*(.*)$/.exec(l);
      if (!m || (m[2] && !/^(?:[=<>!~]=?=?|@|;)/.test(m[2]))) return add('config_syntax', 'Requirement could not be read', [i + 1], 'This line does not match the requirement format.', 'Use name==version.');
      const n = m[1]!.toLowerCase().replace(/[-_.]+/g, '-');
      if (seen.has(n)) add('duplicate_dependency', `“${m[1]}” is listed twice`, [seen.get(n)!, i + 1], 'Different lines can conflict.', 'Keep one requirement.'); seen.set(n, i + 1);
      if (!m[2] || m[2].startsWith(';')) add('unpinned', `“${m[1]}” has no version`, [i + 1], 'The installed version can change between builds.', 'Pin a tested version.');
    });
  } else {
    const seen = new Map<string, number>();
    src.forEach((raw, i) => {
      const l = raw.trim(); if (!l || l.startsWith('#')) return;
      const m = /^(?:export\s+)?([A-Za-z_]\w*)\s*=(.*)$/.exec(l);
      if (!m) return add('config_syntax', 'Line is not NAME=value', [i + 1], 'Each entry needs a name, an equals sign and an optional placeholder.', 'Rewrite the line.');
      if (seen.has(m[1]!)) add('duplicate_variable', `${m[1]} is defined twice`, [seen.get(m[1]!)!, i + 1], 'The later value usually wins.', 'Keep one entry.'); seen.set(m[1]!, i + 1);
    });
  }
  // Placeholders and references are not secrets.
  const placeholder = /(?:your|example|changeme|change-me|placeholder|xxx|<|\$\{|\$\(|\$[A-Z_]|replace|dummy|sample|process\.env|secrets\.|""|'')/i;
  const secretLines = [...new Set(found.filter((f) => f.kind !== 'email').map((f) => f.line))].filter((n) => {
    const l = src[n - 1] ?? '', v = l.replace(/^[^:=]*[:=]\s*/, '').trim();
    return v.length >= 8 && !placeholder.test(l) && !/^(?:true|false|null|\d+|generateValue.*)$/i.test(v);
  });
  if (secretLines.length) add('hardcoded_secret', 'Possible hardcoded secret', secretLines, 'A value on this line looks like a credential. It is hidden in the preview.', 'Move it to your platform’s secret settings and rotate it if it was ever committed.', 'The repository and its history no longer hold a usable credential.');
  return { findings, redacted: text, redactions: found, lineCount: src.length, message: findings.length ? `${findings.length} finding${findings.length > 1 ? 's' : ''}` : 'No problems found by these checks. This does not prove the configuration will deploy.' };
}
