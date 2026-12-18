const stopWords = new Set('a as o os um uma de da das do dos em e ao aos na nas no nos com por para que quem qual quais como quando meu minha meus minhas se foi foram esta estao isso isto esse essa sobre me mostre conte favor diario'.split(' '));

export function terms(text) {
  return new Set((text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .match(/[\p{L}\d]+/gu) ?? []).filter(word => !stopWords.has(word))
    .map(word => word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word));
}

export function buildDiarySearch(sources) {
  const postings = new Map();
  for (const record of sources) {
    for (const term of terms([record.eventDate, record.section, record.text, record.quote].join(' '))) {
      if (!postings.has(term)) postings.set(term, []);
      postings.get(term).push(record);
    }
  }
  return function search(question, previousQuestion = '') {
    const scores = new Map();
    function match(text, weight) {
      for (const term of terms(text)) {
        const hits = postings.get(term) ?? [];
        const score = weight * Math.log1p(sources.length / (1 + hits.length));
        for (const record of hits) scores.set(record, (scores.get(record) ?? 0) + score);
      }
    }
    match(question, 1);
    if (previousQuestion) match(previousQuestion, 0.2);
    const ranked = [...scores.keys()].sort((a, b) => scores.get(b) - scores.get(a) || b.eventDate.localeCompare(a.eventDate));
    return (ranked.length ? ranked : sources).slice(0, 16);
  };
}

function keywords(text) {
  return [...terms(text)].filter((word) => word.length >= 3);
}

function taskKeywords(task) {
  return keywords([task.title, task.project, task.category, task.person, task.blockerReason].join(' '));
}

export function relevance(task, words) {
  return taskKeywords(task).filter((term) => words.has(term)).length;
}

export function relatedHistory(days, start, date, tasks, notes) {
  const today = terms(notes);
  const topics = new Set(tasks.flatMap(taskKeywords));
  if (!topics.size) return [];
  const matches = [];
  for (const [key, day] of Object.entries(days)) {
    if (key < start || key >= date) continue;
    const excerpts = new Set([
      ...(day.closing ?? []).filter((item) => item.kind === 'decision').map((item) => item.text),
      ...day.notes.split(/\n+|(?<=[.!?])\s+/u),
    ]);
    for (const excerpt of excerpts) {
      const text = excerpt.trim().slice(0, 260);
      const words = keywords(text);
      const overlap = words.filter((word) => topics.has(word)).length;
      if (!overlap) continue;
      const shared = words.filter((word) => today.has(word)).length;
      if (overlap < 2 && !shared) continue;
      matches.push({ date: key, text, score: overlap + shared * 2 });
    }
  }
  return matches.sort((a, b) => b.score - a.score || b.date.localeCompare(a.date))
    .slice(0, 8).map(({ date, text }) => ({ date, text }));
}

export function usefulSteps(items, sources, date) {
  const used = new Set();
  const titles = sources.filter((source) => source.taskId).map((source) => new Set(keywords(source.text.split(' · ')[0])));
  return items.filter((item) => {
    const cited = item.sources.map((id) => sources.find((source) => source.id === id));
    if (!cited.length || cited.some((source) => !source) || !item.reason.trim()) return false;
    if (!cited.some((source) => source.taskId || source.date === date)) return false;
    const words = keywords(item.text);
    const signature = words.slice().sort().join(' ');
    if (!signature || used.has(signature) || titles.some((title) => words.every((word) => title.has(word)))) return false;
    used.add(signature);
    return true;
  });
}

export function findEvidence(notes, quote) {
  const trimmed = (quote ?? '').trim();
  if (!trimmed) return '';
  if (notes.includes(trimmed)) return trimmed;
  const withoutBullet = trimmed.replace(/^[•\-*]\s+/u, '').trim();
  if (withoutBullet.length >= 6 && notes.includes(withoutBullet)) return withoutBullet;
  const cleaned = withoutBullet.replace(/[.!?,;:]+$/u, '').trim();
  if (cleaned.length >= 6 && notes.includes(cleaned)) return cleaned;
  const target = cleaned.length >= 6 ? cleaned : withoutBullet || trimmed;
  const pattern = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/gu, '\\s+');
  const match = new RegExp(pattern, 'iu').exec(notes);
  return match ? match[0] : '';
}

export function validResolution(task, match, notes) {
  const evidence = findEvidence(notes, match.evidence);
  if (!evidence || evidence.endsWith('?') || task.source?.text?.includes(evidence)) return false;
  if (match.status === 'done') {
    const pending = evidence.match(/\b(?:agora|já|ainda) (?:posso|preciso|vou) (\p{L}+(?:ar|er|ir|or))\b/iu);
    return match.remainingAction === '' && !(pending && terms(task.title).has(pending[1].toLowerCase()));
  }
  if (match.status !== 'open' || !['waiting', 'blocked'].includes(task.status)) return false;
  const action = match.remainingAction.trim().toLowerCase();
  return /^[\p{L}]+(?:ar|er|ir|or)\b/u.test(action)
    && !/^(?:aguardar|esperar|receber|obter)\b/u.test(action)
    && task.title.toLowerCase().includes(action);
}
