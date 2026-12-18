/** Mapa do acervo em canvas: relevo, trilhas entre notas e percurso dos dias. */
import { isDay, nameOf, relief } from './vetores.js';

const still = matchMedia('(prefers-reduced-motion: reduce)');
const shortDate = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' });
export const dayLabel = (iso) => shortDate.format(new Date(iso + 'T12:00')).replace(' de ', ' ').replace('.', '');
const labelOf = (note) => isDay(note) ? (note.isToday ? 'Hoje' : dayLabel(nameOf(note.path))) : nameOf(note.path);

export function createMap(canvas, { onOpen, onLink }) {
  const context = canvas.getContext('2d');
  const layers = { relief: true, links: true, similar: false, course: true };
  const view = { x: 0, y: 0, scale: 1 };
  let notes = [];
  let index = null;
  let points = new Map();
  let targets = new Map();
  let shown = [];
  let terrain = [];
  let until = '9999';
  let selected = null;
  let hovered = null;
  let marked = null;
  let drag = null;
  let colors = {};
  let frame = 0;
  let motion = 0;
  let inset = { top: 24, bottom: 112 };
  let size = { width: 0, height: 0 };

  const radius = (note) => isDay(note) ? 4 : 5 + Math.min(6, Math.sqrt(index.degree(note.id)) * 1.7);
  const toScreen = ({ x, y }) => ({ x: (x - view.x) * view.scale + size.width / 2, y: (y - view.y) * view.scale + size.height / 2 });
  const toWorld = (x, y) => ({ x: (x - size.width / 2) / view.scale + view.x, y: (y - size.height / 2) / view.scale + view.y });

  function readColors() {
    const style = getComputedStyle(canvas);
    for (const name of ['paper', 'ink', 'muted', 'course', 'contour', 'stream', 'node', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']) colors[name] = style.getPropertyValue('--map-' + name).trim();
  }

  function draw() {
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; paint(); });
  }

  function survey() {
    shown = notes.filter((note) => note.created <= until);
    terrain = relief(shown.map((note) => ({ ...points.get(note.id), weight: isDay(note) ? 0.5 : 0.75 + Math.min(0.5, index.degree(note.id) * 0.06) })));
    draw();
  }

  function line(from, to, gapFrom, gapTo) {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    if (length <= gapFrom + gapTo) return;
    const ux = (to.x - from.x) / length;
    const uy = (to.y - from.y) / length;
    context.beginPath();
    context.moveTo(from.x + ux * gapFrom, from.y + uy * gapFrom);
    context.lineTo(to.x - ux * gapTo, to.y - uy * gapTo);
    context.stroke();
  }

  function paint() {
    if (!size.width) return;
    const ratio = devicePixelRatio;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.globalAlpha = 1;
    context.fillStyle = colors.paper;
    context.fillRect(0, 0, size.width, size.height);
    if (!index) return;

    if (layers.relief) {
      context.save();
      context.translate(size.width / 2, size.height / 2);
      context.scale(view.scale, view.scale);
      context.translate(-view.x, -view.y);
      const tints = [colors.h1, colors.h2, colors.h3, colors.h4, colors.h5, colors.h6];
      terrain.forEach(({ path }, i) => {
        context.fillStyle = tints[Math.min(tints.length - 1, i)];
        context.fill(path, 'evenodd');
      });
      context.strokeStyle = colors.contour;
      terrain.forEach(({ path }, i) => {
        // Como nas cartas, uma curva mestra mais forte a cada quatro.
        context.lineWidth = (i % 4 === 0 ? 1.5 : 0.7) / view.scale;
        context.globalAlpha = i % 4 === 0 ? 0.85 : 0.6;
        context.stroke(path);
      });
      context.restore();
    }

    const focus = hovered ?? selected;
    const visible = new Set(shown.map((note) => note.id));
    const byId = new Map(shown.map((note) => [note.id, note]));
    const screen = new Map(shown.map((note) => [note.id, toScreen(points.get(note.id))]));
    const near = (id) => !hovered || id === hovered || index.linked(id, hovered);
    const fade = (id) => marked ? (marked.has(id) ? 1 : 0.2) : near(id) ? 1 : 0.35;

    if (layers.similar) {
      context.strokeStyle = colors.stream;
      context.setLineDash([5, 4]);
      for (const note of shown) {
        for (const { id, score } of index.similar.get(note.id)) {
          if (!visible.has(id) || index.linked(note.id, id) || (id < note.id && index.similar.get(id).some((item) => item.id === note.id))) continue;
          context.globalAlpha = Math.min(1, 0.45 + score) * Math.min(fade(id), fade(note.id));
          context.lineWidth = 1 + score * 3;
          line(screen.get(note.id), screen.get(id), radius(note) + 2, radius(byId.get(id)) + 2);
        }
      }
      context.setLineDash([]);
    }

    if (layers.links) {
      context.strokeStyle = colors.ink;
      for (const note of shown) {
        for (const id of index.links.get(note.id)) {
          if (!visible.has(id) || (id < note.id && index.links.get(id).has(note.id))) continue;
          const strong = focus === note.id || focus === id;
          // As ligações dos dias ficam discretas: o percurso já mostra por onde passaram.
          context.globalAlpha = (strong ? 1 : isDay(note) ? 0.16 : 0.55) * Math.min(fade(id), fade(note.id));
          context.lineWidth = strong ? 2.2 : 1.2;
          line(screen.get(note.id), screen.get(id), radius(note) + 1, radius(byId.get(id)) + 1);
        }
      }
    }

    const course = layers.course ? shown.filter(isDay).sort((a, b) => nameOf(a.path).localeCompare(nameOf(b.path))) : [];
    context.strokeStyle = colors.course;
    context.lineWidth = 2.4;
    course.forEach((note, i) => {
      const at = screen.get(note.id);
      context.globalAlpha = fade(note.id);
      if (i) line(screen.get(course[i - 1].id), at, 13, 13);
      context.beginPath();
      if (i === 0 && course.length > 1) {
        const next = screen.get(course[1].id);
        const angle = Math.atan2(next.y - at.y, next.x - at.x);
        for (const turn of [0, 2.094, 4.189]) context.lineTo(at.x + Math.cos(angle + turn) * 13, at.y + Math.sin(angle + turn) * 13);
        context.closePath();
      } else context.arc(at.x, at.y, 11, 0, 7);
      context.stroke();
      if (i === course.length - 1) {
        context.beginPath();
        context.arc(at.x, at.y, 15.5, 0, 7);
        context.stroke();
      }
    });

    for (const note of shown) {
      const at = screen.get(note.id);
      context.globalAlpha = fade(note.id);
      context.beginPath();
      context.arc(at.x, at.y, radius(note), 0, 7);
      context.fillStyle = isDay(note) ? colors.ink : colors.node;
      context.fill();
      context.strokeStyle = colors.ink;
      context.lineWidth = 1.8;
      if (!isDay(note)) context.stroke();
      if (note.id === selected) {
        context.beginPath();
        context.arc(at.x, at.y, radius(note) * 0.45, 0, 7);
        context.fillStyle = colors.course;
        if (!isDay(note)) context.fill();
        context.strokeStyle = colors.course;
        context.lineWidth = 3;
        context.beginPath();
        context.arc(at.x, at.y, (isDay(note) && layers.course ? 20 : radius(note) + 5), 0, 7);
        context.stroke();
      }
    }

    if (drag?.from) {
      const from = screen.get(drag.from);
      context.globalAlpha = 1;
      context.strokeStyle = colors.course;
      context.lineWidth = 2.5;
      context.setLineDash([7, 5]);
      line(from, drag, radius(byId.get(drag.from)) + 2, 0);
      context.setLineDash([]);
      if (hovered && hovered !== drag.from) {
        const at = screen.get(hovered);
        context.beginPath();
        context.arc(at.x, at.y, 16, 0, 7);
        context.stroke();
      }
    }
    labels(screen, fade, focus);
  }

  function labels(screen, fade, focus) {
    const taken = [];
    const place = (box) => {
      if (taken.some((other) => box.x < other.x + other.w && other.x < box.x + box.w && box.y < other.y + other.h && other.y < box.y + box.h)) return false;
      taken.push(box);
      return true;
    };
    const write = (text, x, y, font, color, alpha) => {
      context.font = font;
      context.globalAlpha = alpha;
      context.lineJoin = 'round';
      context.lineWidth = 4;
      context.strokeStyle = colors.paper;
      context.strokeText(text, x, y);
      context.fillStyle = color;
      context.fillText(text, x, y);
    };
    context.textBaseline = 'middle';

    // Nome do assunto: itálico serifado, como os acidentes geográficos em uma carta.
    const groups = new Map();
    for (const note of shown) {
      const subject = index.subjects.get(note.id);
      if (!subject || isDay(note)) continue;
      if (!groups.has(subject)) groups.set(subject, []);
      groups.get(subject).push(screen.get(note.id));
    }
    const titleSize = Math.max(17, Math.min(30, 25 * Math.sqrt(view.scale)));
    const dots = shown.map((note) => screen.get(note.id));
    context.textAlign = 'center';
    context.letterSpacing = '1px';
    for (const [subject, members] of groups) {
      const font = `italic 600 ${titleSize}px "Literata Variable", serif`;
      context.font = font;
      const w = context.measureText(subject).width + 12;
      const h = titleSize * 1.15;
      const middle = members.reduce((sum, p) => sum + p.x, 0) / members.length;
      // Não corta o nome na borda enquanto o centro do assunto estiver à vista.
      const x = middle < 0 || middle > size.width ? middle : Math.max(w / 2, Math.min(size.width - w / 2, middle));
      const y = members.reduce((sum, p) => sum + p.y, 0) / members.length;
      const cost = (cx, cy) => dots.filter((p) => Math.abs(p.x - cx) < w / 2 + 10 && Math.abs(p.y - cy) < h / 2 + 10).length * 40 + Math.hypot(cx - x, cy - y) * 0.35
        + taken.filter((box) => Math.abs(box.x + box.w / 2 - cx) < (box.w + w) / 2 && Math.abs(box.y + box.h / 2 - cy) < (box.h + h) / 2).length * 300;
      let best = [x, y];
      for (const dx of [0, -40, 40, -80, 80]) for (const dy of [0, -28, 28, -56, 56, -84, 84]) if ((!dx || (x + dx > w / 2 && x + dx < size.width - w / 2)) && cost(x + dx, y + dy) < cost(...best)) best = [x + dx, y + dy];
      taken.push({ x: best[0] - w / 2, y: best[1] - h / 2, w, h });
      write(subject, ...best, font, colors.ink, marked || hovered ? 0.45 : 1);
    }
    context.letterSpacing = '0px';
    context.textAlign = 'left';
    for (const p of dots) taken.push({ x: p.x - 5, y: p.y - 5, w: 10, h: 10 });

    const rank = (note) => (note.id === focus ? 1e4 : 0) + (note.id === selected ? 5e3 : 0) + (marked?.has(note.id) ? 2e3 : 0)
      + (focus && index.linked(note.id, focus) ? 1e3 : 0) + (isDay(note) ? -5 : 0) + index.degree(note.id);
    for (const note of [...shown].sort((a, b) => rank(b) - rank(a))) {
      const important = rank(note) >= 1e3;
      if (!important && view.scale < (isDay(note) ? 0.85 : 0.5)) continue;
      const at = screen.get(note.id);
      const name = labelOf(note);
      const text = name.length > 34 ? name.slice(0, 32) + '…' : name;
      const day = isDay(note);
      const font = `${important ? 650 : 480} ${day ? 12 : 13}px "Atkinson Hyperlegible Next Variable", sans-serif`;
      context.font = font;
      const w = context.measureText(text).width;
      const gap = day && layers.course ? 17 : radius(note) + 6;
      const spots = [[gap, 0], [-gap - w, 0], [-w / 2, gap + 7], [-w / 2, -gap - 7]];
      const spot = spots.find(([dx, dy]) => at.x + dx > 6 && at.x + dx + w < size.width - 6 && place({ x: at.x + dx - 2, y: at.y + dy - 8, w: w + 4, h: 16 })) ?? (note.id === focus ? spots[0] : null);
      if (spot) write(text, at.x + spot[0], at.y + spot[1], font, day && layers.course ? colors.course : colors.ink, fade(note.id));
    }
  }

  function bounds(list) {
    const xs = list.map((id) => targets.get(id).x);
    const ys = list.map((id) => targets.get(id).y);
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  }

  function glide(goal, duration = 420) {
    const start = { ...view };
    const began = performance.now();
    const run = ++motion;
    const step = (now) => {
      if (run !== motion) return;
      const t = still.matches ? 1 : Math.min(1, (now - began) / duration);
      const eased = 1 - (1 - t) ** 3;
      for (const key of ['x', 'y', 'scale']) view[key] = start[key] + (goal[key] - start[key]) * eased;
      draw();
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function fit(animate = true) {
    if (!notes.length || !size.width) return;
    const box = bounds(notes.map((note) => note.id));
    const pad = Math.min(90, size.width * 0.13);
    const scale = Math.min(1.6, (size.width - pad * 2) / (box.right - box.left + 1), (size.height - inset.top - inset.bottom - 50) / (box.bottom - box.top + 1));
    const goal = { scale, x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 + (inset.bottom - inset.top) / 2 / scale };
    if (animate) glide(goal); else { motion += 1; Object.assign(view, goal); draw(); }
  }

  function zoom(factor, x = size.width / 2, y = size.height / 2) {
    motion += 1;
    const before = toWorld(x, y);
    view.scale = Math.max(0.15, Math.min(4, view.scale * factor));
    const after = toWorld(x, y);
    view.x += before.x - after.x;
    view.y += before.y - after.y;
    draw();
  }

  let settling = 0;
  function moveTo(next) {
    const from = new Map([...next].map(([id, point]) => [id, points.get(id) ?? point]));
    // Recalcular o relevo a cada quadro só compensa em acervos pequenos.
    const first = points.size === 0 || next.size > 300;
    targets = next;
    const began = performance.now();
    const run = ++settling;
    const step = (now) => {
      if (run !== settling) return;
      const t = first || still.matches ? 1 : Math.min(1, (now - began) / 450);
      const eased = 1 - (1 - t) ** 3;
      points = new Map([...next].map(([id, to]) => {
        const start = from.get(id);
        return [id, { x: start.x + (to.x - start.x) * eased, y: start.y + (to.y - start.y) * eased }];
      }));
      survey();
      if (t < 1) requestAnimationFrame(step);
    };
    step(began);
  }

  function hit(x, y) {
    let best = null;
    let distance = 18;
    for (const note of shown) {
      const at = toScreen(points.get(note.id));
      const d = Math.hypot(at.x - x, at.y - y) - radius(note) * 0.5;
      if (d < distance) { distance = d; best = note.id; }
    }
    return best;
  }

  const pointers = new Map();
  const local = (event) => { const box = canvas.getBoundingClientRect(); return { x: event.clientX - box.left, y: event.clientY - box.top }; };
  canvas.addEventListener('pointerdown', (event) => {
    if (event.button) return;
    const at = local(event);
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, at);
    motion += 1;
    drag = pointers.size > 1 ? { pinch: true, moved: true } : { ...at, start: at, target: hit(at.x, at.y), moved: false };
  });
  canvas.addEventListener('pointermove', (event) => {
    const at = local(event);
    if (drag?.pinch && pointers.has(event.pointerId)) {
      const before = [...pointers.values()];
      pointers.set(event.pointerId, at);
      const after = [...pointers.values()];
      if (after.length < 2) return;
      const span = ([a, b]) => Math.hypot(a.x - b.x, a.y - b.y) || 1;
      zoom(span(after) / span(before), (after[0].x + after[1].x) / 2, (after[0].y + after[1].y) / 2);
      return;
    }
    const over = hit(at.x, at.y);
    if (drag) {
      if (!drag.moved && Math.hypot(at.x - drag.start.x, at.y - drag.start.y) < 5) return;
      drag.moved = true;
      if (drag.target) drag.from = drag.target;
      else { view.x -= (at.x - drag.x) / view.scale; view.y -= (at.y - drag.y) / view.scale; }
      drag.x = at.x; drag.y = at.y;
      canvas.style.cursor = drag.from ? 'crosshair' : 'grabbing';
      hovered = drag.from ? over : null;
      draw();
    } else if (over !== hovered) {
      hovered = over;
      canvas.style.cursor = over ? 'pointer' : '';
      draw();
    }
  });
  const release = (event) => {
    pointers.delete(event.pointerId);
    const done = drag;
    drag = null;
    canvas.style.cursor = '';
    if (done && event.type === 'pointerup') {
      if (!done.moved && done.target) onOpen(done.target);
      else if (done.from && hovered && hovered !== done.from) onLink(done.from, hovered);
    }
    hovered = null;
    draw();
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('pointerleave', () => { if (!drag && hovered) { hovered = null; draw(); } });
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault();
    const { x, y } = local(event);
    zoom(Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.0022)), x, y);
  }, { passive: false });
  canvas.addEventListener('keydown', (event) => {
    const step = 60 / view.scale;
    const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (event.metaKey || event.ctrlKey) return;
    if (moves[event.key]) { motion += 1; view.x += moves[event.key][0]; view.y += moves[event.key][1]; draw(); }
    else if (event.key === '+' || event.key === '=') zoom(1.25);
    else if (event.key === '-') zoom(0.8);
    else if (event.key === '0') fit();
    else return;
    event.preventDefault();
  });

  new ResizeObserver(([entry]) => {
    const before = size.width;
    size = { width: entry.contentRect.width, height: entry.contentRect.height };
    canvas.width = Math.round(size.width * devicePixelRatio);
    canvas.height = Math.round(size.height * devicePixelRatio);
    if (Math.abs(before - size.width) > 60) fit(false);
    paint();
  }).observe(canvas);
  document.fonts.ready.then(draw);
  readColors();

  return {
    layers,
    get positions() { return targets; },
    setData(nextNotes, nextIndex, nextPoints) {
      const first = !notes.length;
      notes = nextNotes;
      index = nextIndex;
      hovered = null;
      moveTo(nextPoints);
      if (first) fit(false);
    },
    select(id) { selected = id; draw(); },
    /** Leva a nota à área visível sem mudar o zoom, só quando ela está fora de vista. */
    reveal(id) {
      if (!targets.has(id) || !size.width) return;
      const at = toScreen(targets.get(id));
      if (at.x > 60 && at.x < size.width - 60 && at.y > 60 && at.y < size.height - inset.bottom) return;
      glide({ ...targets.get(id), scale: view.scale });
    },
    mark(ids) { marked = ids; draw(); },
    setUntil(date) { until = date; survey(); },
    refresh() { readColors(); draw(); },
    fit, zoom,
  };
}
