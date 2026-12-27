/** Background worker. It needs QUEUE_URL and stops with a real error when that setting is gone. */
const fs = require('node:fs'), path = require('node:path'), file = path.join(process.env.DATA || '/data', 'worker.env');
function loadConfig() { const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', v = /^QUEUE_URL=(.+)$/m.exec(text)?.[1]; if (!v) throw new Error('Missing required environment variable QUEUE_URL'); return { queue: v }; }
console.log('Worker starting'); setTimeout(() => { loadConfig(); console.log('Worker ready'); setInterval(loadConfig, 3000); }, 2000); process.on('SIGTERM', () => process.exit(0));
