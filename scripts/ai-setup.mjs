/** Downloads the two free models OpsPilot uses on this computer. Ollama itself is installed by you from ollama.com. */
import { spawnSync } from 'node:child_process';
const base = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434', up = await fetch(`${base}/api/tags`).then((r) => r.json(), () => null);
if (!up) { console.error('Ollama is not running. Install it from https://ollama.com/download, open it once, and run this again.'); process.exit(1); }
const have = (up.models ?? []).map((m) => m.name.replace(/:latest$/, ''));
for (const [m, why, size] of [['all-minilm', 'search by meaning', '46 MB'], ['qwen2.5:3b', 'explanations and Copilot', '1.9 GB']]) { if (have.includes(m)) { console.log(`${m} is already here.`); continue; } console.log(`Downloading ${m} for ${why}, ${size}…`); if (spawnSync('ollama', ['pull', m], { stdio: 'inherit' }).status !== 0) { console.error(`Could not download ${m}.`); process.exit(1); } }
console.log('Done. In OpsPilot, open Settings and allow AI-assisted answers. "pnpm ai:test" checks the models with real failures.');
