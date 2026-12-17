import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const desktop = fileURLToPath(new URL('src/desktop.ts', import.meta.url));
const webRuntime = fileURLToPath(new URL('src/web/runtime.ts', import.meta.url));

/** Build da versão web publicada (PWA): troca o runtime Tauri pelo do navegador e gera o service worker. */
function webApp() {
  return {
    name: 'rastro-web',
    enforce: 'pre',
    // Todo import de src/desktop.ts passa a usar o runtime do navegador.
    async resolveId(source, importer, options) {
      if (!/(^|\/)desktop$/.test(source)) return null;
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      return resolved?.id === desktop ? webRuntime : resolved;
    },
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
  // O endereço do serviço de sincronização vem da variável RASTRO_SYNC_URL, como no desktop.
  envPrefix: ['VITE_', 'RASTRO_SYNC_URL'],
  plugins: [webApp()],
  build: { target: 'safari17', outDir: 'dist-web' },
} : {
  clearScreen: false,
  build: {
    target: 'safari17',
    rollupOptions: { input: { main: 'index.html', capture: 'capture.html', notes: 'notas.html' } },
  },
});
