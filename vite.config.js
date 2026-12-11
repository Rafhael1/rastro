import { defineConfig } from 'vite';

export default defineConfig({
  clearScreen: false,
  build: {
    target: 'safari17',
    rollupOptions: { input: { main: 'index.html', capture: 'capture.html' } },
  },
});
