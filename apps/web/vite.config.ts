import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
// The browser suite runs under the same policy as render.yaml and vercel.json.
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: blob:; connect-src 'self' http://localhost:8787; worker-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
export default defineConfig(({ command }) => {
  if (command === 'build' && process.env.CI_DEPLOY && !/^https:\/\//.test(process.env.VITE_API_ORIGIN ?? '')) throw new Error('VITE_API_ORIGIN must be an https origin for a deploy build');
  return { plugins: [react(), tailwindcss()], server: { port: 5173, strictPort: true, open: process.env.OPSPILOT_OPEN === '1' }, preview: { port: 5173, strictPort: true, headers: { 'Content-Security-Policy': CSP } }, build: { target: 'es2022', sourcemap: false, modulePreload: { polyfill: false }, assetsInlineLimit: 0 }, worker: { format: 'es' as const } };
});
