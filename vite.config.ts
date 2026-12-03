import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist/client', emptyOutDir: true, sourcemap: false, chunkSizeWarningLimit: 1000 },
  // `npm run dev` serves the web app; run `npx wrangler dev` alongside it for the API.
  server: { proxy: { '/api': 'http://127.0.0.1:8787' } },
});
