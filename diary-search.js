const stopWords = new Set('a as o os um uma de da das do dos em e ao aos na nas no nos com por para que quem qual quais como quando meu minha meus minhas se foi foram esta estao isso isto esse essa sobre me mostre conte favor diario'.split(' '));

function terms(text) {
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
