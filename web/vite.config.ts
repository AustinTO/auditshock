import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/v1': {
        target: process.env.AUDITSHOCK_DEV_API_ORIGIN || 'http://127.0.0.1:8787',
        changeOrigin: true,
      },
      '/health': {
        target: process.env.AUDITSHOCK_DEV_API_ORIGIN || 'http://127.0.0.1:8787',
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    target: 'es2022',
  },
});
