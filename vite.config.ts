import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { pcubesApiPlugin } from './tools/pcubesVitePlugin';

export default defineConfig({
  base: '/rubiks-cube/',
  plugins: [react(), pcubesApiPlugin()],
  server: {
    port: 5188,
    host: '127.0.0.1',
  },
});
