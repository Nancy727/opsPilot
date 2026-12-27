import model from './failure.model.json';
/** A trained model that names the kind of failure in a log. Trained by ml/failures.py on real tool output. */
export type FailureKind = 'access' | 'code' | 'config' | 'crash' | 'dependency' | 'lint' | 'network' | 'resources' | 'test';
export const KINDS: Record<FailureKind, { label: string; checks: string[] }> = {
  access: { label: 'Permission or sign-in problem', checks: ['Check that the token or account this job uses still exists and has not expired.', 'Compare the permission it needs with what it has. Do not widen it further than that.'] },
  code: { label: 'Code that does not compile', checks: ['Open the first file and line the compiler names. Later errors often follow from it.', 'Compare it with the last commit that built.'] },
  config: { label: 'Missing or invalid configuration', checks: ['Compare setting names and files with the last run that worked.', 'Check that the setting exists for this environment, not only on your machine.'] },
  crash: { label: 'Program crash', checks: ['Read the error at the top of the stack trace, then find the first frame in your own code.', 'Repeat it with the same input.'] },
  dependency: { label: 'Missing or conflicting dependency', checks: ['Check that the package is declared and that the lockfile was committed.', 'Install from a clean checkout and compare versions.'] },
  lint: { label: 'Style or static check', checks: ['Run the same checker locally and fix the first rule it names.', 'Check whether the checker or its rules were updated.'] },
  network: { label: 'Network or connection problem', checks: ['Check that the address and port are right from where this ran. localhost inside a container is the container.', 'Check whether the other service was up at that time.'] },
  resources: { label: 'Out of memory, disk or time', checks: ['Compare peak use with the limit of the machine or container.', 'Check whether the input or the parallelism grew.'] },
  test: { label: 'Failing test', checks: ['Run the first failing test on its own.', 'Decide whether the code or the expected value changed.'] },
};
const HOT = /error|fail|cannot|not found|denied|refused|unable|missing|no such|exception|panic|fatal|expected|invalid|unexpected|undefined|unknown|timed? ?out|memory|space|assert|warning|must|unused|required|✖|not ok|traceback|resolve|unauthor|forbidden|exceeded/i;
export function failureTokens(text: string): Set<string> {
  const all = text.split('\n').slice(0, 400), hot = all.filter((l) => HOT.test(l)).slice(0, 40), out = new Set<string>();
  for (const line of hot.length ? hot : all) {
    const ws = (line.slice(0, 400).match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+|[0-9]+/g) ?? []).map((w) => w.toLowerCase()).filter((w) => w.length < 25).map((w) => (/^\d/.test(w) ? '0' : w));
    ws.forEach((w, i) => { out.add(w); if (i) out.add(`${ws[i - 1]} ${w}`); if (w.length > 5) out.add(`${w.slice(0, 5)}*`); });
  }
  return out;
}
let index: Map<string, number> | null = null; const weight = (row: string, i: number) => ((row.charCodeAt(i * 2) - 65) << 4) + (row.charCodeAt(i * 2 + 1) - 65) - 128;
export interface Kind { kind: FailureKind; label: string; probability: number; /** False when the model is not confident enough to be relied on. */ sure: boolean; because: string[] }
/** Null when the text has too few known words to say anything. */
export function classifyFailure(text: string): Kind | null {
  index ??= new Map(model.terms.map((t, i) => [t, i])); const hit: number[] = []; for (const t of failureTokens(text)) { const i = index.get(t); if (i !== undefined) hit.push(i); } if (hit.length < 3) return null;
  const x = 1 / Math.sqrt(hit.length), z = model.weights.map((row, k) => model.bias[k]! + model.scale * x * hit.reduce((a, i) => a + weight(row, i), 0)), top = Math.max(...z), e = z.map((v) => Math.exp(v - top)), sum = e.reduce((a, b) => a + b, 0), k = z.indexOf(top), kind = model.labels[k] as FailureKind, probability = e[k]! / sum;
  return { kind, label: KINDS[kind].label, probability: Math.round(probability * 1000) / 1000, sure: probability >= model.level, because: hit.map((i) => [model.terms[i]!, weight(model.weights[k]!, i)] as const).filter(([t, w]) => w > 0 && !t.endsWith('*') && !/^0$/.test(t)).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([t]) => t) };
}
