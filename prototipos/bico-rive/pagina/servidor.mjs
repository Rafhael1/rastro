/*
 * Servidor da página de comparação. Lê o desenho e as cores direto do app, então o lado SVG é sempre o atual.
 * `/?csp=app` serve com a mesma política de segurança do Rastro, sem liberar WebAssembly.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const here = new URL('.', import.meta.url);
const port = Number(process.env.PORT ?? 8790);
const runtime = 'node_modules/@rive-app/canvas-lite/';
const files = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/pagina.css': ['pagina.css', 'text/css; charset=utf-8'],
  '/pagina.mjs': ['pagina.mjs', 'text/javascript; charset=utf-8'],
  '/bico.riv': ['../build/bico-rive.riv', 'application/octet-stream'],
  '/rive.js': [`${runtime}rive.js`, 'text/javascript; charset=utf-8'],
  '/rive.wasm': [`${runtime}rive.wasm`, 'application/wasm'],
  '/mascot-art.js': ['../../../mascot-art.js', 'text/javascript; charset=utf-8'],
  '/styles.css': ['../../../styles.css', 'text/css; charset=utf-8'],
};

const policy = (wasm) => `default-src 'self'; script-src 'self'${wasm ? " 'wasm-unsafe-eval'" : ''}; img-src 'self' blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`;

createServer(async (request, response) => {
  const url = new URL(request.url, `http://127.0.0.1:${port}`);
  response.setHeader('Content-Security-Policy', policy(url.searchParams.get('csp') !== 'app'));
  if (url.pathname === '/pesos.json') {
    const weigh = async (path) => {
      const bytes = await readFile(new URL(path, here));
      return { bytes: bytes.length, gzip: gzipSync(bytes).length };
    };
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({
      desenho: await weigh('../build/bico-rive.riv'),
      motorJs: await weigh(`${runtime}rive.js`),
      motorWasm: await weigh(`${runtime}rive.wasm`),
      svg: await weigh('../../../mascot-art.js'),
    }));
    return;
  }
  const file = files[url.pathname];
  if (!file) { response.writeHead(404).end(); return; }
  response.setHeader('Content-Type', file[1]);
  response.end(await readFile(new URL(file[0], here)));
}).listen(port, '127.0.0.1', () => console.log(`Bico em Rive: http://127.0.0.1:${port}`));
