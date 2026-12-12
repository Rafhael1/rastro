import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

/** Build da versão web publicada (PWA): troca o runtime Tauri pelo do navegador e gera o service worker. */
function webApp() {
  return {
    name: 'rastro-web',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replace('/src/main.ts', '/src/web/main.ts').replace('</title>', `</title>
  <meta name="theme-color" content="#131a23">
  <meta name="description" content="Diário pessoal de trabalho com IA.">
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="icon" href="/icons/favicon-32.png" sizes="32x32">
  <link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">`),
    },
    generateBundle(_, bundle) {
      const files = Object.keys(bundle).filter((name) => name !== 'index.html').map((name) => '/' + name);
      const version = createHash('sha256').update(files.join()).digest('hex').slice(0, 12);
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: readFileSync('src/web/sw.js', 'utf8').replace('__FILES__', JSON.stringify(files)).replace('__VERSION__', version),
      });
    },
  };
}

export default defineConfig(({ mode }) => mode === 'web' ? {
  clearScreen: false,
  publicDir: 'src/web/public',
  resolve: { alias: [{ find: /^\.\/src\/desktop$/, replacement: '/src/web/runtime.ts' }] },
  plugins: [webApp()],
  build: { target: 'safari17', outDir: 'dist-web' },
} : {
  clearScreen: false,
  build: {
    target: 'safari17',
    rollupOptions: { input: { main: 'index.html', capture: 'capture.html' } },
  },
});
