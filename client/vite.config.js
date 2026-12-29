import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // На GitHub Pages приложение живёт в подпапке /currency_lab/ (spec 004).
  base: process.env.VITE_BASE ?? '/',
  server: {
    port: 5173,
    // Запросы /api из браузера уходят на Node-сервер. Так не нужен CORS.
    proxy: { '/api': 'http://localhost:3001' },
  },
});
