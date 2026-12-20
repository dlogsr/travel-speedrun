import react from '@vitejs/plugin-react';
import {defineConfig} from 'vite';

// GitHub Pages serves the app from /<repo-name>/; set BASE_PATH in CI (defaults to / for local dev)
export default defineConfig({
  base: process.env.BASE_PATH ?? '/',
  plugins: [react()],
  worker: {format: 'es'},
});
