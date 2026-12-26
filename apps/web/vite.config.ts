import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
export default defineConfig(({ command }) => {
  if (command === 'build' && process.env.CI_DEPLOY && !/^https:\/\//.test(process.env.VITE_API_ORIGIN ?? '')) throw new Error('VITE_API_ORIGIN must be an https origin for a deploy build');
  return { plugins: [react(), tailwindcss()], server: { port: 5173, strictPort: true }, preview: { port: 5173, strictPort: true }, build: { target: 'es2022', sourcemap: false, modulePreload: { polyfill: false }, assetsInlineLimit: 0 }, worker: { format: 'es' as const } };
});
