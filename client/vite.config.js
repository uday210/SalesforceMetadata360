import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Forward API calls to the Express backend so the browser never needs
    // to know about CORS or the backend port.
    proxy: {
      '/api': 'http://localhost:3001',
    },
  },
});
