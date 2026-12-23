/*
 * Bico, o mascote do Rastro: um bico de pena que deixa um rastro pontilhado, como o logo.
 * As asas são a linguagem corporal dele: sobem quando acha algo e se fecham quando fica em dúvida,
 * para o humor aparecer na silhueta, não só no rosto.
 *
 * Voz do Bico:
 * - fala em primeira pessoa, com frases curtas;
 * - descreve o que encontrou e o próximo passo, nunca culpa ("Duas retomadas passaram da data", não "Você atrasou");
 * - comemora pouco, só em marcos (fechar o dia, concluir todas as tarefas);
 * - fica de fora quando o app falha: o aviso diz o que houve, sem mascote.
 *
 * Este módulo só desenha. As cores vêm da paleta ativa (`--accent` e `--accent-ink`) e os movimentos, de `styles.css`.
 */

/** Humores aceitos. `think` mostra o rastro sendo escrito enquanto a IA trabalha; `unsure`, que faltou contexto. */
export const mascotStates = ['rest', 'think', 'found', 'unsure', 'ok', 'celebrate'];

const BODY = 'M15 12Q32 3 49 12Q52 14 51 21L50 33Q48 46 32 71Q16 46 14 33L13 21Q12 14 15 12Z';

/** Asa direita em repouso; a esquerda é o espelho dela em torno de x = 32. */
const WING = 'M44 28C54 26 62 32 62.5 43C60 43.8 58 43.2 56.3 41.6C56.2 44.6 54.6 46.6 51.8 47.4C50.8 45.2 49 44 44 43Z';

/** Giro das asas em graus, a partir do ombro. Valores negativos levantam. */
const WINGS = {
  rest: { left: 4, right: 0 },
  think: { left: 8, right: -34 },
  found: { left: -44, right: -58 },
  unsure: { left: 30, right: 26 },
  ok: { left: 4, right: -80 },
  celebrate: { left: -78, right: -90 },
};

const EYES = {
  rest: '<ellipse cx="25" cy="25" rx="3.2" ry="4.4"/><ellipse cx="39.5" cy="25" rx="3.2" ry="4.4"/><circle class="shine" cx="26.2" cy="23.2" r="1.1"/><circle class="shine" cx="40.7" cy="23.2" r="1.1"/>',
  found: '<ellipse cx="24.5" cy="24.5" rx="4.1" ry="5.5"/><ellipse cx="39.5" cy="24.5" rx="4.1" ry="5.5"/><circle class="shine" cx="26" cy="22.3" r="1.7"/><circle class="shine" cx="41" cy="22.3" r="1.7"/>',
  think: '<ellipse cx="28" cy="23.5" rx="2.9" ry="3.9"/><ellipse cx="42" cy="23.5" rx="2.9" ry="3.9"/><path class="line" d="M38.5 16.5q3.5-2 6.5.4"/>',
  unsure: '<ellipse cx="25.5" cy="26.5" rx="2.9" ry="3.8"/><ellipse cx="38.5" cy="26.5" rx="2.9" ry="3.8"/><path class="line" d="M20 20.4q3.2-.4 6-2.4M44 20.4q-3.2-.4-6-2.4"/>',
  ok: '<ellipse cx="25" cy="25" rx="3.2" ry="4.4"/><circle class="shine" cx="26.2" cy="23.2" r="1.1"/><path class="line" d="M35.5 26.2q4-5 8 0"/>',
  celebrate: '<path class="line" d="M20.5 26q4-6 8 0M35.5 26q4-6 8 0"/>',
};

const MOUTHS = {
  rest: '<path class="line" d="M28.5 33q4 3.2 7.5-.5"/>',
  found: '<ellipse cx="32" cy="35" rx="2.6" ry="3"/>',
  think: '<path class="line" d="M33 34.5q2.5-1 4.5 0"/>',
  unsure: '<path class="line" d="M28.8 35.6q3.2-1.8 6.2.6"/>',
  ok: '<path class="line" d="M27.5 32.5q4.5 5 9 0"/>',
  celebrate: '<path d="M26.5 31.5h11q-.6 7.5-5.5 7.5t-5.5-7.5Z"/>',
};

const EXTRAS = {
  celebrate: '<g class="bico-confetti"><rect x="5" y="-2" width="4" height="7" rx="1.4" transform="rotate(-24 7 1)"/><rect x="56" y="-4" width="4" height="7" rx="1.4" transform="rotate(26 58 -1)"/><circle cx="21" cy="-3" r="2.2"/><circle cx="44" cy="-4" r="2"/></g>',
  found: '<path class="bico-spark" d="M59-4l1.8 5 5 1.8-5 1.8-1.8 5-1.8-5-5-1.8 5-1.8Z"/>',
};

const TRAIL = '<g class="bico-trail"><circle cx="38" cy="79" r="2"/><circle cx="45" cy="82" r="2"/><circle cx="52.5" cy="82.5" r="2"/><circle cx="59.5" cy="80" r="2"/><circle cx="65.5" cy="75.5" r="2"/></g>';

/** Larguras com classe em `styles.css` (`.bico.w-N`); a altura segue o `viewBox`. */
export const mascotSizes = [18, 28, 36, 52, 84];

/**
 * SVG do Bico. Decorativo: o texto ao lado carrega a informação.
 * `head` omite o rastro, para avatares pequenos.
 */
export function mascotSVG({ state = 'rest', size = 52, head = false } = {}) {
  if (!mascotSizes.includes(size)) throw new Error(`Tamanho do Bico sem estilo: ${size}`);
  if (!mascotStates.includes(state)) throw new Error(`Humor do Bico desconhecido: ${state}`);
  const wing = (side, turn) => `<g class="bico-wing is-${side}"><path transform="rotate(${turn} 49 31)" d="${WING}"/></g>`;
  return `<svg class="bico w-${size} s-${state}" viewBox="${head ? '-1 2 66 70' : '-1 -8 70 94'}" aria-hidden="true" focusable="false">`
    + `<g class="bico-motion"><g class="bico-body"><g transform="matrix(-1 0 0 1 64 0)">${wing('left', WINGS[state].left)}</g>${wing('right', WINGS[state].right)}`
    + `<path class="bico-shape" d="${BODY}"/><path class="bico-gleam" d="M19 16.5q-2 8 0 13"/>`
    + '<path class="bico-slit" d="M32 51v18"/><circle class="bico-hole" cx="32" cy="48" r="2.6"/>'
    + '<g class="bico-cheeks"><ellipse cx="20" cy="32" rx="3" ry="1.9"/><ellipse cx="44.5" cy="32" rx="3" ry="1.9"/></g>'
    + `<g class="bico-eyes">${EYES[state]}</g><g class="bico-mouth">${MOUTHS[state]}</g></g></g>`
    + (head ? '' : TRAIL) + (EXTRAS[state] ?? '') + '</svg>';
}
