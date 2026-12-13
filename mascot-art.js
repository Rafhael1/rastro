/*
 * Bico, o mascote do Rastro: um bico de pena que deixa um rastro pontilhado, como o logo.
 *
 * Voz do Bico:
 * - fala em primeira pessoa, com frases curtas;
 * - descreve o que encontrou e o próximo passo, nunca culpa ("Duas retomadas passaram da data", não "Você atrasou");
 * - comemora pouco, só em marcos (fechar o dia, concluir todas as tarefas).
 *
 * Este módulo só desenha. As cores vêm da paleta ativa (`--accent` e `--accent-ink`).
 */

/** Humores aceitos. `think` mostra o rastro sendo escrito enquanto a IA trabalha. */
export const mascotStates = ['rest', 'think', 'found', 'alert', 'ok', 'celebrate', 'sleep'];

const BODY = 'M15 12Q32 3 49 12Q52 14 51 21L50 33Q48 46 32 71Q16 46 14 33L13 21Q12 14 15 12Z';

const EYES = {
  rest: '<ellipse cx="25" cy="25" rx="2.9" ry="4"/><ellipse cx="39" cy="25" rx="2.9" ry="4"/>',
  found: '<ellipse cx="25" cy="24.5" rx="3.4" ry="4.8"/><ellipse cx="39" cy="24.5" rx="3.4" ry="4.8"/><circle class="shine" cx="26.2" cy="22.6" r="1.2"/><circle class="shine" cx="40.2" cy="22.6" r="1.2"/>',
  think: '<ellipse cx="27.5" cy="22.5" rx="2.6" ry="3.6"/><ellipse cx="41" cy="22.5" rx="2.6" ry="3.6"/>',
  alert: '<ellipse cx="25" cy="26" rx="2.9" ry="3.9"/><ellipse cx="39" cy="26" rx="2.9" ry="3.9"/><path class="line" d="M20.5 19.5l7 1.8M43.5 19.5l-7 1.8"/>',
  ok: '<path class="line" d="M21.5 26q3.5-4.6 7 0M35.5 26q3.5-4.6 7 0"/>',
  celebrate: '<path class="line" d="M21.5 25q3.5-5 7 0M35.5 25q3.5-5 7 0"/>',
  sleep: '<path class="line" d="M21.5 25q3.5 3 7 0M35.5 25q3.5 3 7 0"/>',
};

const MOUTHS = {
  rest: '<path class="line" d="M28.5 33q3.5 3 7 0"/>',
  found: '<ellipse cx="32" cy="34" rx="2.2" ry="2.6"/>',
  think: '<path class="line" d="M29.5 34h5"/>',
  alert: '<path class="line" d="M27.5 35q1.5-2 3 0t3 0t3 0"/>',
  ok: '<path class="line" d="M28 32.5q4 4.4 8 0"/>',
  celebrate: '<path d="M27.5 32h9q-.6 6-4.5 6t-4.5-6Z"/>',
  sleep: '<ellipse cx="32" cy="34" rx="1.6" ry="1.9"/>',
};

/** Larguras com classe em `styles.css` (`.bico.w-N`); a altura segue o `viewBox`. */
export const mascotSizes = [14, 18, 22, 30, 40];

/**
 * SVG do Bico. Decorativo: o texto ao lado carrega a informação.
 * `head` omite o rastro, para avatares pequenos.
 */
export function mascotSVG({ state = 'rest', size = 40, head = false } = {}) {
  if (!mascotSizes.includes(size)) throw new Error(`Tamanho do Bico sem estilo: ${size}`);
  const mood = mascotStates.includes(state) ? state : 'rest';
  const viewBox = head ? '8 0 48 74' : '0 -10 72 100';
  const trail = head ? '' : '<g class="bico-trail"><circle cx="37" cy="79" r="2"/><circle cx="44" cy="82" r="2"/><circle cx="51.5" cy="82.5" r="2"/><circle cx="58.5" cy="80" r="2"/><circle cx="64.5" cy="75.5" r="2"/></g>';
  const extra = mood === 'celebrate' && !head
    ? '<g class="bico-confetti"><rect x="2" y="6" width="4" height="7" rx="1.4" transform="rotate(-24 4 9)"/><rect x="60" y="2" width="4" height="7" rx="1.4" transform="rotate(26 62 5)"/><circle cx="6" cy="36" r="2.2"/><circle cx="63" cy="30" r="2"/></g>'
    : mood === 'found' && !head ? '<path class="bico-spark" d="M58 6l1.8 5 5 1.8-5 1.8-1.8 5-1.8-5-5-1.8 5-1.8Z"/>'
      : mood === 'sleep' && !head ? '<g class="bico-zzz"><text x="52" y="10">z</text><text x="59" y="0">z</text></g>'
        : '';
  return `<svg class="bico w-${size} s-${mood}${head ? ' is-head' : ''}" viewBox="${viewBox}" aria-hidden="true" focusable="false">`
    + `<g class="bico-motion"><g class="bico-body"><path class="bico-shape" d="${BODY}"/>`
    + '<path class="bico-gleam" d="M19 17q-2 8 0 15"/>'
    + '<path class="bico-slit" d="M32 51v18"/><circle class="bico-hole" cx="32" cy="48" r="2.6"/>'
    + `<g class="bico-cheeks"><ellipse cx="20.5" cy="31" rx="2.8" ry="1.7"/><ellipse cx="43.5" cy="31" rx="2.8" ry="1.7"/></g>`
    + `<g class="bico-eyes">${EYES[mood]}</g><g class="bico-mouth">${MOUTHS[mood]}</g></g></g>`
    + trail + extra + '</svg>';
}
