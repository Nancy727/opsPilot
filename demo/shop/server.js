/** The demo shop: a real HTTP service with real metrics, plus a page of switches that break it for real. No packages needed. */
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const DATA = process.env.DATA || '/data', PORT = Number(process.env.PORT || 4100), file = (n) => path.join(DATA, n), read = (n) => { try { return fs.readFileSync(file(n), 'utf8'); } catch { return ''; } };
const GOOD = 'QUEUE_URL=redis://queue:6379\n', SRC = path.join(__dirname, 'src'), broken = { errors: false, slow: false };
fs.mkdirSync(file('src'), { recursive: true }); for (const f of fs.readdirSync(SRC)) fs.copyFileSync(path.join(SRC, f), file(`src/${f}`)); fs.writeFileSync(file('worker.env'), GOOD);
const seen = { 200: 0, 500: 0 }, LE = [0.05, 0.1, 0.25, 0.5, 1, 2.5], bucket = LE.map(() => 0); let sum = 0, total = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function order(res) {
  const t = process.hrtime.bigint(); await wait(15 + Math.random() * 25 + (broken.slow ? 1400 : 0)); const bad = broken.errors && Math.random() < 0.7, s = Number(process.hrtime.bigint() - t) / 1e9;
  seen[bad ? 500 : 200]++; sum += s; total++; LE.forEach((b, i) => { if (s <= b) bucket[i]++; }); if (bad) console.error('Error: payment gateway returned HTTP 503 for /api/orders'); if (res) { res.writeHead(bad ? 500 : 200, { 'content-type': 'application/json' }); res.end(JSON.stringify(bad ? { error: 'payment gateway unavailable' } : { ok: true })); }
}
// Steady visitors, so the graphs have something to show.
setInterval(() => void order(null), 400);
async function build() { if (!process.env.JENKINS_URL) return; try { await fetch(`${process.env.JENKINS_URL}/job/demo-shop/build`, { method: 'POST', headers: { authorization: `Basic ${Buffer.from(`demo:${process.env.JENKINS_TOKEN}`).toString('base64')}` } }); } catch (e) { console.error(`Jenkins is not ready yet: ${e.message}`); } }
const state = () => ({ errors: broken.errors, slow: broken.slow, worker: !/^QUEUE_URL=/m.test(read('worker.env')), build: read('src/cart.js').includes('order.totl') });
const SWITCH = {
  errors: () => { broken.errors = !broken.errors; }, slow: () => { broken.slow = !broken.slow; },
  worker: () => fs.writeFileSync(file('worker.env'), state().worker ? GOOD : '# QUEUE_URL was removed\n'),
  build: async () => { const src = read('src/cart.js'); fs.writeFileSync(file('src/cart.js'), state().build ? src.replace('order.totl', 'order.total') : src.replace('order.total.toFixed', 'order.totl.toFixed')); await build(); },
};
const TEXT = { errors: ['Failing payments', '7 of 10 orders return HTTP 500, and so does the health check. Prometheus, Grafana and the uptime check notice.'], slow: ['Slow responses', 'Every order takes 1.4 seconds longer. The slowdown model and Prometheus notice.'], worker: ['Worker without its setting', 'Removes QUEUE_URL. The worker crashes and Docker keeps restarting it.'], build: ['Bug in the code', 'Puts a typing error in cart.js and starts a Jenkins build. Its tests fail.'] };
const page = () => { const s = state(); return `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width"><title>Demo shop</title><style>body{font:16px/1.5 system-ui;max-width:42rem;margin:3rem auto;padding:0 1rem;background:#f5f3ee;color:#17201c}form{background:#fff;border-radius:16px;padding:1rem 1.25rem;margin:0 0 1rem;display:flex;gap:1rem;align-items:center;justify-content:space-between}h2{font-size:1.1rem;margin:0}p{margin:.2rem 0}button{font:inherit;padding:.6rem 1rem;border-radius:12px;border:1px solid #14523f;background:#14523f;color:#fff;min-width:7rem;cursor:pointer}button.on{background:#a3162b;border-color:#a3162b}</style><h1>Demo shop</h1><p>Break something here, then watch OpsPilot find it.</p>${Object.entries(TEXT).map(([k, [h, t]]) => `<form method="post" action="/switch/${k}"><div><h2>${h}${s[k] ? ' (broken now)' : ''}</h2><p>${t}</p></div><button class="${s[k] ? 'on' : ''}">${s[k] ? 'Repair' : 'Break'}</button></form>`).join('')}</html>`; };
const metrics = () => ['# TYPE http_requests_total counter', ...Object.entries(seen).map(([s, n]) => `http_requests_total{service="shop",status="${s}"} ${n}`), '# TYPE http_request_duration_seconds histogram', ...LE.map((b, i) => `http_request_duration_seconds_bucket{service="shop",le="${b}"} ${bucket[i]}`), `http_request_duration_seconds_bucket{service="shop",le="+Inf"} ${total}`, `http_request_duration_seconds_sum{service="shop"} ${sum}`, `http_request_duration_seconds_count{service="shop"} ${total}`, ''].join('\n');
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), send = (code, type, body) => { res.writeHead(code, { 'content-type': type }); res.end(body); };
  if (req.method === 'POST' && req.headers.origin && new URL(req.headers.origin).host !== req.headers.host) return send(403, 'text/plain', 'Use the page itself.');
  if (u.pathname === '/health') { if (broken.slow) await wait(1400); return broken.errors ? send(500, 'text/plain', 'payment gateway unavailable') : send(200, 'text/plain', 'shop ok'); }
  if (u.pathname === '/metrics') return send(200, 'text/plain; version=0.0.4', metrics()); if (u.pathname === '/api/orders') return void order(res);
  if (u.pathname === '/.well-known/opspilot-verification.txt') { const p = read('proof.txt'); return p ? send(200, 'text/plain', p) : send(404, 'text/plain', 'missing'); }
  if (req.method === 'PUT' && u.pathname === '/proof') { let b = ''; for await (const c of req) if ((b += c).length > 300) return send(413, 'text/plain', 'too long'); fs.writeFileSync(file('proof.txt'), b.trim()); return send(204, 'text/plain'); }
  const k = /^\/switch\/(\w+)$/.exec(u.pathname)?.[1]; if (req.method === 'POST' && k && Object.hasOwn(SWITCH, k)) { await SWITCH[k](); console.log(`Switch ${k}: ${state()[k] ? 'broken' : 'repaired'}`); res.writeHead(303, { location: '/' }); return res.end(); }
  if (u.pathname === '/state') return send(200, 'application/json', JSON.stringify(state())); return u.pathname === '/' ? send(200, 'text/html', page()) : send(404, 'text/plain', 'not found');
}).listen(PORT, () => console.log(`Demo shop on port ${PORT}`));
process.on('SIGTERM', () => process.exit(0));
