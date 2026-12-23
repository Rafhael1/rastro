import { mascotSVG } from './mascot-art.js';

/*
 * Bico grande da tela Hoje, animado pelo Rive. O motor e a cena são arquivos do próprio app; nada vem de outro endereço.
 * A cena é `prototipos/bico-rive/scene.rml`, que também descreve o contrato usado aqui.
 */
const engineURL = new URL('./node_modules/@rive-app/canvas-lite/rive.js', import.meta.url).href;
const wasmURL = new URL('./node_modules/@rive-app/canvas-lite/rive.wasm', import.meta.url).href;
const sceneURL = new URL('./bico.riv', import.meta.url).href;

/** O pacote do Rive não é um módulo ES: carregado como script, ele cria `window.rive` em todos os ambientes. */
function loadEngine() {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = engineURL;
    script.addEventListener('load', () => resolve(window.rive));
    script.addEventListener('error', () => reject(new Error('Motor do Rive indisponível.')));
    document.head.append(script);
  });
}

async function loadScene(canvas) {
  const { Rive, RiveFile, RuntimeLoader, Layout, Fit, Alignment } = await loadEngine();
  RuntimeLoader.setWasmUrl(wasmURL);
  RuntimeLoader.setWasmFallbackUrl(null); // Sem isto, uma falha local buscaria o motor em um CDN.
  const riveFile = new RiveFile({ src: sceneURL });
  await riveFile.init();
  return new Promise((resolve, reject) => {
    const scene = new Rive({
      riveFile, canvas, stateMachine: 'Bico', autoplay: true, autoBind: true,
      layout: new Layout({ fit: Fit.Contain, alignment: Alignment.Center }),
      onLoad: () => resolve(scene),
      onLoadError: reject,
    });
  });
}

/** Cores da paleta ativa. A asa segue a mistura de `.bico-wing` em `styles.css`. */
function paletteColors() {
  const style = getComputedStyle(document.documentElement);
  const read = (name) => {
    const hex = style.getPropertyValue(name).trim().slice(1);
    return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
  };
  const accent = read('--accent');
  const ink = read('--accent-ink');
  return { accent, ink, wing: accent.map((channel, at) => Math.round(channel * .76 + ink[at] * .24)) };
}

/**
 * Monta o Bico em `host`. O SVG aparece enquanto a cena carrega, se ela falhar e com movimento reduzido;
 * neste último caso, ou com o Bico oculto, o motor nem é carregado.
 */
export function createStage(host) {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = document.createElement('canvas');
  let state = 'rest';
  let visible = false;
  let started = false;
  let scene = null;

  function render() {
    if (!scene || still.matches) {
      host.innerHTML = mascotSVG({ state, size: 84 });
      return;
    }
    if (!canvas.isConnected) host.replaceChildren(canvas);
    scene.viewModelInstance.enum('mood').value = state;
    scene.viewModelInstance.trigger('replay').trigger();
  }

  function paint() {
    if (!scene) return;
    for (const [name, [red, green, blue]] of Object.entries(paletteColors())) scene.viewModelInstance.color(name).rgb(red, green, blue);
  }

  // Fora da tela Hoje ou oculto, o canvas mede zero e a animação para.
  const observer = new ResizeObserver(() => {
    if (!canvas.clientWidth) {
      scene.stopRendering();
      return;
    }
    scene.resizeDrawingSurfaceToCanvas();
    scene.startRendering();
  });

  function look({ clientX, clientY }) {
    if (!canvas.clientWidth) return;
    const box = canvas.getBoundingClientRect();
    const reach = (value) => Math.max(-1, Math.min(1, value));
    scene.viewModelInstance.number('lookX').value = reach((clientX - box.left - box.width * .48) / 260);
    scene.viewModelInstance.number('lookY').value = reach((clientY - box.top - box.height * .38) / 220);
  }

  async function start() {
    if (started || !visible || still.matches) return;
    started = true;
    try {
      scene = await loadScene(canvas);
    } catch (error) {
      console.error('A animação do Bico não carregou.', error);
      return;
    }
    paint();
    render();
    observer.observe(canvas);
    if (matchMedia('(pointer: fine)').matches) addEventListener('pointermove', look);
  }

  still.addEventListener('change', () => {
    render();
    void start();
  });

  return {
    /** Mostra o humor e refaz a reação, mesmo quando ele se repete. */
    show(next) {
      state = next;
      render();
    },
    setVisible(next) {
      visible = next;
      void start();
    },
    paint,
  };
}
