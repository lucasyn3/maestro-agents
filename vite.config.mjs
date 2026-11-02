import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const server = `127.0.0.1:${process.env.MAESTRO_PORT || 4317}`;

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 2000 },
  server: {
    port: 5173,
    proxy: {
      '/api': `http://${server}`,
      '/ws': { target: `ws://${server}`, ws: true },
    },
  },
});
