const stopWords = new Set('a as o os um uma de da das do dos em e ao aos na nas no nos com por para que quem qual quais como quando meu minha meus minhas se foi foram esta estao isso isto esse essa sobre me mostre conte favor diario'.split(' '));

export function terms(text) {
  return new Set((text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .match(/[\p{L}\d]+/gu) ?? []).filter(word => !stopWords.has(word))
    .map(word => word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word));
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
