/*
 * Vetores, assuntos e posições do mapa.
 *
 * No protótipo o vetor é TF-IDF, calculado aqui mesmo: aproxima notas que usam as mesmas palavras.
 * No produto, `vectorize` é o ponto a trocar por embeddings. O resto só depende da semelhança entre notas.
 */
import { terms } from '../diary-search.js';
import { linkTargets, plainText, tagsOf } from './markdown.js';

const common = new Set('mais menos muito antes depois ainda quando onde porque pois tudo nada cada outro outra qualquer mesmo mesma ser era sao tem ter ver vez dois duas tres cinco quem ela ele eles nao sim sem ate entre logo aqui hoje dia agora precisa fica ficou vira pode algo alguem motivo decisao rever proxima conversa'.split(' '));
const keys = new Map();

function keyOf(word) {
  if (!keys.has(word)) {
    const [key] = terms(word);
    keys.set(word, key && key.length > 2 && !common.has(key) && !/^\d+$/.test(key) ? key : null);
  }
  return keys.get(word);
}

export const nameOf = (path) => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '');
export const folderOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
export const isDateName = (path) => /^\d{4}-\d{2}-\d{2}$/.test(nameOf(path));
export const isDay = (note) => Boolean(note?.diary);
export const fold = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function vectorize(notes) {
  const surfaces = new Map();
  const counts = notes.map((note) => {
    const count = new Map();
    const add = (text, weight) => {
      for (const word of text.toLowerCase().match(/[\p{L}\d]+/gu) ?? []) {
        const key = keyOf(word);
        if (!key) continue;
        count.set(key, (count.get(key) ?? 0) + weight);
        if (!surfaces.has(key)) surfaces.set(key, word);
      }
    };
    if (!isDay(note)) add(nameOf(note.path), 2);
    add(tagsOf(note.text).join(' '), 2);
    add(plainText(note.text), 1);
    return count;
  });
  const frequency = new Map();
  for (const count of counts) for (const key of count.keys()) frequency.set(key, (frequency.get(key) ?? 0) + 1);
  const vectors = counts.map((count) => {
    const vector = new Map([...count].map(([key, n]) => [key, (1 + Math.log(n)) * Math.log(1 + notes.length / frequency.get(key))]));
    const length = Math.hypot(...vector.values()) || 1;
    for (const [key, value] of vector) vector.set(key, value / length);
    return vector;
  });
  return { vectors, surfaces };
}

function compare(a, b) {
  const [small, large] = a.size < b.size ? [a, b] : [b, a];
  let score = 0;
  const shared = [];
  for (const [key, value] of small) {
    const product = value * (large.get(key) ?? 0);
    if (product) shared.push([key, product]);
    score += product;
  }
  return { score, shared };
}

/** Localiza a nota citada em `[[alvo]]`, pelo caminho completo ou pelo nome. */
export function resolver(notes) {
  const byPath = new Map();
  const byName = new Map();
  for (const note of notes) {
    byPath.set(fold(note.path.replace(/\.md$/i, '')), note);
    const name = fold(nameOf(note.path));
    if (!byName.has(name)) byName.set(name, note);
  }
  return (target) => {
    const wanted = fold(target.replace(/\.md$/i, ''));
    return byPath.get(wanted) ?? byName.get(wanted);
  };
}

/** Menor semelhança tratada como "assunto parecido". */
const SIMILAR = 0.1;

export function buildIndex(notes) {
  const resolve = resolver(notes);
  const { vectors, surfaces } = vectorize(notes);
  const links = new Map(notes.map((note) => [note.id, new Set()]));
  const backlinks = new Map(notes.map((note) => [note.id, new Set()]));
  for (const note of notes) {
    for (const target of linkTargets(note.text)) {
      const found = resolve(target);
      if (!found || found.id === note.id) continue;
      links.get(note.id).add(found.id);
      backlinks.get(found.id).add(note.id);
    }
  }
  const similar = new Map(notes.map((note) => [note.id, []]));
  for (let i = 0; i < notes.length; i += 1) {
    for (let j = i + 1; j < notes.length; j += 1) {
      const { score, shared } = compare(vectors[i], vectors[j]);
      if (score < SIMILAR) continue;
      const words = shared.sort((a, b) => b[1] - a[1]).slice(0, 3).map(([key]) => surfaces.get(key));
      similar.get(notes[i].id).push({ id: notes[j].id, score, words });
      similar.get(notes[j].id).push({ id: notes[i].id, score, words });
    }
  }
  for (const list of similar.values()) list.sort((a, b) => b.score - a.score).splice(6);

  const subjects = new Map();
  for (const note of notes) {
    const [tag] = tagsOf(note.text);
    if (tag) subjects.set(note.id, tag);
  }
  // Nota sem etiqueta entra no assunto da vizinha mais parecida que tenha um.
  for (const note of notes) {
    if (subjects.has(note.id)) continue;
    const near = similar.get(note.id).find((item) => tagsOf(notes.find((other) => other.id === item.id).text).length);
    if (near) subjects.set(note.id, subjects.get(near.id));
  }
  const linked = (a, b) => links.get(a).has(b) || links.get(b).has(a);
  return { resolve, links, backlinks, similar, subjects, linked, degree: (id) => links.get(id).size + backlinks.get(id).size };
}

export const hash = (text) => [...text].reduce((value, char) => Math.imul(value ^ char.charCodeAt(0), 16777619) >>> 0, 2166136261) / 4294967296;

/** Distribui as notas: ligação e semelhança aproximam, o resto se afasta. Parte das posições anteriores quando existem. */
export function layout(notes, index, previous = new Map()) {
  const spacing = 86;
  const names = [...new Set(index.subjects.values())].sort();
  const points = notes.map((note) => {
    if (previous.has(note.id)) return { ...previous.get(note.id) };
    const anchor = [...index.links.get(note.id), ...index.similar.get(note.id).map((item) => item.id)].map((id) => previous.get(id)).find(Boolean);
    const angle = hash(note.path) * Math.PI * 2;
    const order = names.indexOf(index.subjects.get(note.id));
    const around = (order / Math.max(1, names.length)) * Math.PI * 2;
    const base = anchor ?? { x: Math.cos(around) * 300, y: Math.sin(around) * 220 };
    return { x: base.x + Math.cos(angle) * 60, y: base.y + Math.sin(angle) * 60 };
  });
  const position = new Map(notes.map((note, i) => [note.id, i]));
  const springs = [];
  notes.forEach((note, i) => {
    for (const id of index.links.get(note.id)) springs.push([i, position.get(id), isDay(note) ? 0.7 : 0.4]);
    for (const { id, score } of index.similar.get(note.id)) springs.push([i, position.get(id), score * 0.8]);
  });
  const settled = notes.filter((note) => previous.has(note.id)).length > notes.length * 0.7;
  const rounds = Math.ceil(Math.min(settled ? 50 : 360, 4e7 / (notes.length ** 2 + 1)));
  for (let round = 0; round < rounds; round += 1) {
    const limit = (settled ? 6 : 34) * (1 - round / rounds) + 0.4;
    const push = points.map((point) => ({ x: -point.x * 0.07, y: -point.y * 0.07 }));
    for (let i = 0; i < points.length; i += 1) {
      for (let j = i + 1; j < points.length; j += 1) {
        const dx = points[i].x - points[j].x || 0.1;
        const dy = points[i].y - points[j].y || 0.1;
        const square = dx * dx + dy * dy;
        // Forte de perto, para os nomes caberem, e quase nula de longe, para um assunto isolado não fugir do mapa.
        // Os dias cabem entre as notas que citam, sem empurrá-las.
        const room = isDay(notes[i]) || isDay(notes[j]) ? 0.45 : 0.85;
        const force = (room * spacing * spacing / square) * Math.exp(-square / (2 * (spacing * 2.2) ** 2));
        push[i].x += dx * force; push[i].y += dy * force;
        push[j].x -= dx * force; push[j].y -= dy * force;
      }
    }
    for (const [i, j, weight] of springs) {
      const dx = points[i].x - points[j].x;
      const dy = points[i].y - points[j].y;
      const distance = Math.hypot(dx, dy) || 1;
      const force = (Math.max(0, distance - spacing * 0.8) / distance) * weight * 0.5;
      push[i].x -= dx * force; push[i].y -= dy * force;
      push[j].x += dx * force; push[j].y += dy * force;
    }
    const centers = new Map();
    notes.forEach((note, i) => {
      const subject = index.subjects.get(note.id);
      if (!subject || isDay(note)) return;
      const center = centers.get(subject) ?? { x: 0, y: 0, n: 0 };
      center.x += points[i].x; center.y += points[i].y; center.n += 1;
      centers.set(subject, center);
    });
    notes.forEach((note, i) => {
      const center = !isDay(note) && centers.get(index.subjects.get(note.id));
      if (center) {
        push[i].x += (center.x / center.n - points[i].x) * 0.22;
        push[i].y += (center.y / center.n - points[i].y) * 0.22;
      }
      const length = Math.hypot(push[i].x, push[i].y) || 1;
      points[i].x += (push[i].x / length) * Math.min(length, limit);
      points[i].y += (push[i].y / length) * Math.min(length, limit);
    });
  }
  return new Map(notes.map((note, i) => [note.id, points[i]]));
}

/** Altura do terreno em uma grade e curvas de nível como `Path2D`, em coordenadas do mapa. */
export function relief(points, step = 0.26) {
  const sigma = 54;
  const cell = 10;
  if (!points.length) return [];
  const pad = sigma * 3.6;
  const left = Math.min(...points.map((p) => p.x)) - pad;
  const top = Math.min(...points.map((p) => p.y)) - pad;
  const columns = Math.ceil((Math.max(...points.map((p) => p.x)) + pad - left) / cell) + 1;
  const rows = Math.ceil((Math.max(...points.map((p) => p.y)) + pad - top) / cell) + 1;
  const height = new Float32Array(columns * rows);
  const reach = Math.ceil((sigma * 3.4) / cell);
  for (const point of points) {
    const column = Math.round((point.x - left) / cell);
    const row = Math.round((point.y - top) / cell);
    for (let r = Math.max(1, row - reach); r < Math.min(rows - 1, row + reach); r += 1) {
      for (let c = Math.max(1, column - reach); c < Math.min(columns - 1, column + reach); c += 1) {
        const x = left + c * cell;
        const y = top + r * cell;
        // Leve irregularidade fixa no espaço, para as curvas parecerem terreno e não círculos.
        const dx = x - point.x + Math.sin(y / 31) * 9 + Math.sin((x + y) / 17) * 4;
        const dy = y - point.y + Math.cos(x / 37) * 9 + Math.sin((x - y) / 21) * 4;
        height[r * columns + c] += point.weight * Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
      }
    }
  }
  const highest = height.reduce((a, b) => Math.max(a, b), 0);
  const levels = [];
  for (let level = step * 0.6; level < highest; level += step) levels.push({ level, path: contour(height, columns, rows, level, left, top, cell) });
  return levels;
}

function contour(height, columns, rows, level, left, top, cell) {
  // Cada aresta cruzada recebe um identificador. Duas células a compartilham, então todo anel se fecha.
  const next = new Map();
  const join = (a, b) => {
    if (next.has(a)) next.get(a).push(b); else next.set(a, [b]);
    if (next.has(b)) next.get(b).push(a); else next.set(b, [a]);
  };
  for (let r = 0; r < rows - 1; r += 1) {
    for (let c = 0; c < columns - 1; c += 1) {
      const at = r * columns + c;
      const code = (height[at] > level ? 8 : 0) | (height[at + 1] > level ? 4 : 0) | (height[at + columns + 1] > level ? 2 : 0) | (height[at + columns] > level ? 1 : 0);
      if (code === 0 || code === 15) continue;
      const up = at * 2, down = (at + columns) * 2, west = at * 2 + 1, east = (at + 1) * 2 + 1;
      if (code === 5) { join(west, up); join(down, east); }
      else if (code === 10) { join(west, down); join(up, east); }
      else if (code === 1 || code === 14) join(west, down);
      else if (code === 2 || code === 13) join(down, east);
      else if (code === 3 || code === 12) join(west, east);
      else if (code === 4 || code === 11) join(up, east);
      else if (code === 6 || code === 9) join(up, down);
      else join(west, up);
    }
  }
  const spot = (edge) => {
    const at = edge >> 1;
    const other = edge & 1 ? at + columns : at + 1;
    const t = (level - height[at]) / (height[other] - height[at]);
    return [left + ((at % columns) + (edge & 1 ? 0 : t)) * cell, top + (Math.floor(at / columns) + (edge & 1 ? t : 0)) * cell];
  };
  const path = new Path2D();
  const seen = new Set();
  for (const start of next.keys()) {
    if (seen.has(start)) continue;
    const ring = [];
    for (let edge = start; edge !== undefined; edge = next.get(edge).find((id) => !seen.has(id))) {
      seen.add(edge);
      ring.push(spot(edge));
    }
    const middle = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    path.moveTo(...middle(ring.at(-1), ring[0]));
    ring.forEach((point, i) => path.quadraticCurveTo(...point, ...middle(point, ring[(i + 1) % ring.length])));
    path.closePath();
  }
  return path;
}
