import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Запросы /api из браузера уходят на Node-сервер. Так не нужен CORS.
    proxy: { '/api': 'http://localhost:3001' },
  },
});
