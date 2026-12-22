import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    // Detrás de un proxy/DNS (p. ej. tamaya.k1t.eu) el Host no es localhost.
    allowedHosts: true,
    // /auth/* (login OAuth) por el mismo origen que la web. En Docker el target
    // es el servicio `api`; fuera de Docker, la API en localhost.
    proxy: {
      '/auth': { target: process.env.VITE_AUTH_PROXY_TARGET || 'http://localhost:3001', changeOrigin: false },
    },
  },
});
