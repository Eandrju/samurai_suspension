import { defineConfig } from 'vite';
// Relative base: works under /samurai_suspension/ on Pages and at / locally.
export default defineConfig({ base: './', build: { target: 'es2022' }, worker: { format: 'es' } });
