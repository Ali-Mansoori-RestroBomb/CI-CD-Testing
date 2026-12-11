import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  // 5176 is in server/src/cors_origin.js DEV_PORTS.
  server: { port: 5176, strictPort: true },
});
