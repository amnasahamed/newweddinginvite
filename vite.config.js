import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

const projectRoot = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  base: './', // Ensures relative asset paths for Netlify, Vercel, and Electron
  server: {
    port: 3000,
    host: true
  },
  build: {
    target: 'esnext',
    assetsInlineLimit: 4096, // Inline small assets under 4kb to reduce HTTP requests
    chunkSizeWarningLimit: 1000,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        admin: fileURLToPath(new URL('./admin.html', import.meta.url)),
        partners: fileURLToPath(new URL('./partners.html', import.meta.url)),
        manager: fileURLToPath(new URL('./manager.html', import.meta.url)),
        legal: fileURLToPath(new URL('./legal.html', import.meta.url))
      },
      output: {
        manualChunks: undefined, // Single clean bundle for zero roundtrip delays
      }
    }
  }
});
