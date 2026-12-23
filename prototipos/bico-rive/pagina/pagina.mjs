import { mascotSVG, mascotStates } from '/mascot-art.js';

const { Rive, RiveFile, RuntimeLoader, Layout, Fit, Alignment } = window.rive;
const $ = (id) => document.getElementById(id);

const moods = {
  rest: ['Repouso', 'Tudo em dia por aqui.'],
  think: ['Pensando', 'Estou lendo suas anotações…'],
  found: ['Achou', 'Achei três registros sobre isso.'],
  unsure: ['Em dúvida', 'Não encontrei registros sobre isso.'],
  ok: ['Ok', 'Pronto, guardei no dia de hoje.'],
  celebrate: ['Comemorar', 'Dia fechado. Bom trabalho.'],
};
const palettes = { '': 'Nanquim', terracota: 'Terracota', oceano: 'Oceano', floresta: 'Floresta', lavanda: 'Lavanda', ambar: 'Âmbar', cereja: 'Cereja', petroleo: 'Petróleo', grafite: 'Grafite' };
const sizes = [28, 36, 52, 160];
const still = matchMedia('(prefers-reduced-motion: reduce)');

const bicos = [];
let mood = 'rest';

/** Lê as cores da paleta ativa; a asa segue a mesma mistura de `.bico-wing` em styles.css. */
function paletteColors() {
  const style = getComputedStyle(document.documentElement);
  const read = (name) => {
    const hex = style.getPropertyValue(name).trim().slice(1);
    return [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
  };
  const accent = read('--accent');
  const ink = read('--accent-ink');
  const wing = accent.map((channel, at) => Math.round(channel * .76 + ink[at] * .24));
  return { accent, ink, wing };
}

function paint(bico) {
  const colors = paletteColors();
  for (const [name, [r, g, b]] of Object.entries(colors)) bico.viewModelInstance.color(name).rgb(r, g, b);
}

function drawSvgs() {
  for (const cell of document.querySelectorAll('[data-svg]')) {
    const size = Number(cell.dataset.svg);
    cell.innerHTML = mascotSVG({ state: mood, size: size > 52 ? 52 : size, head: size < 52 });
    if (size > 52) cell.firstElementChild.classList.add('t160');
  }
}

function setMood(next) {
  mood = next;
  $('fala').textContent = moods[mood][1];
  for (const button of $('humores').children) button.setAttribute('aria-pressed', String(button.dataset.mood === mood));
  for (const bico of bicos) {
    bico.viewModelInstance.enum('mood').value = mood;
    bico.viewModelInstance.trigger('replay').trigger();
  }
  drawSvgs();
}

function setPalette(name) {
  if (name) document.documentElement.dataset.palette = name;
  else delete document.documentElement.dataset.palette;
  for (const button of $('paletas').children) button.setAttribute('aria-pressed', String(button.dataset.palette === name));
  bicos.forEach(paint);
}

function choice(parent, label, key, value, onPick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.dataset[key] = value;
  button.addEventListener('click', () => onPick(value));
  parent.append(button);
}

function buildTable() {
  const table = $('comparar');
  for (const kind of ['SVG', 'Rive']) {
    table.append(Object.assign(document.createElement('span'), { textContent: kind }));
    for (const size of sizes) {
      const cell = document.createElement('div');
      cell.className = size > 52 ? 'celula so-largo' : 'celula';
      if (kind === 'SVG') cell.dataset.svg = size;
      else {
        const frame = document.createElement('div');
        frame.className = `moldura t${size}`;
        frame.append(document.createElement('canvas'));
        cell.append(frame);
      }
      table.append(cell);
    }
  }
}

function mount(riveFile, canvas) {
  return new Promise((resolve, reject) => {
    const bico = new Rive({
      riveFile, canvas, stateMachine: 'Bico', autoplay: true, autoBind: true,
      layout: new Layout({ fit: Fit.Contain, alignment: Alignment.Center }),
      onLoad: () => { bico.resizeDrawingSurfaceToCanvas(); paint(bico); bicos.push(bico); resolve(bico); },
      onLoadError: reject,
    });
  });
}

function followPointer(bico, canvas) {
  addEventListener('pointermove', (event) => {
    const box = canvas.getBoundingClientRect();
    const reach = (value) => Math.max(-1, Math.min(1, value));
    bico.viewModelInstance.number('lookX').value = reach((event.clientX - box.left - box.width * .48) / 260);
    bico.viewModelInstance.number('lookY').value = reach((event.clientY - box.top - box.height * .38) / 220);
  });
}

async function showWeights() {
  const weights = await fetch('/pesos.json').then((response) => response.json());
  const kb = (bytes) => `${(bytes / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 0 })} KB`;
  const rows = [
    ['SVG de hoje', weights.svg.gzip],
    ['Desenho em Rive', weights.desenho.gzip],
    ['Motor do Rive', weights.motorJs.gzip + weights.motorWasm.gzip],
  ];
  for (const [label, gzip] of rows) {
    const item = document.createElement('div');
    item.append(
      Object.assign(document.createElement('dt'), { textContent: label }),
      Object.assign(document.createElement('dd'), { textContent: `${kb(gzip)} compactado` }),
    );
    $('pesos').append(item);
  }
}

/** Com movimento reduzido o motor nem carrega: o SVG de hoje já é a pose parada. */
function showStill() {
  $('palco').innerHTML = mascotSVG({ state: mood, size: 52 });
}

async function start() {
  for (const state of mascotStates) choice($('humores'), moods[state][0], 'mood', state, setMood);
  for (const [name, label] of Object.entries(palettes)) choice($('paletas'), label, 'palette', name, setPalette);
  $('repetir').addEventListener('click', () => setMood(mood));
  buildTable();
  setMood('rest');
  setPalette('');
  showWeights();
  if (still.matches) { showStill(); return; }

  RuntimeLoader.setWasmUrl('/rive.wasm');
  const file = new RiveFile({ src: '/bico.riv' });
  await file.init();
  const stage = document.createElement('canvas');
  stage.setAttribute('aria-hidden', 'true');
  $('palco').append(stage);
  followPointer(await mount(file, stage), stage);
  for (const canvas of document.querySelectorAll('.moldura canvas')) {
    canvas.setAttribute('aria-hidden', 'true');
    await mount(file, canvas);
  }
  window.bicos = bicos;
}

start().catch((error) => { $('erro').textContent = `O motor do Rive não carregou: ${error?.message ?? error}`; });
