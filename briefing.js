export function isPending(task) {
  return ['open', 'waiting', 'blocked'].includes(task.status);
}

export function reviewsFor(days, date) {
  return Object.keys(days).filter((key) => key <= date).sort().reverse()
    .flatMap((key) => days[key].tasks.filter((task) => isPending(task)
      && (task.reviewOn ? task.reviewOn <= date : key < date && task.status === 'open'))
      .map((task) => ({ key, task })))
    .sort((a, b) => (a.task.reviewOn ?? '9999-12-31').localeCompare(b.task.reviewOn ?? '9999-12-31'));
}

export function titleKey(title) {
  return title.normalize('NFC').trim().replace(/[.!?]+$/u, '').replace(/\s+/gu, ' ').toLocaleLowerCase('pt-BR');
}

export function hasTask(days, date, title) {
  const key = titleKey(title);
  return Object.entries(days).some(([day, record]) => record.tasks.some((task) =>
    (isPending(task) || (day === date && task.status === 'done')) && titleKey(task.title) === key));
}

// Only flag an explicit negation of the same decision, never a similarity of topics.
export function oppositeDecision(days, date, text) {
  const decision = titleKey(text).match(/^(decidimos|definimos|decisão:) (não )?(.+)$/u);
  if (!decision) return;
  const [, verb, negative, subject] = decision;
  const opposite = verb + ' ' + (negative ? '' : 'não ') + subject;
  for (const key of Object.keys(days).filter((key) => key < date).sort().reverse()) {
    for (const item of (days[key].closing ?? []).slice().reverse()) {
      if (item.kind !== 'decision') continue;
      if (titleKey(item.text) === titleKey(text)) return;
      if (titleKey(item.text) === opposite) return { key, text: item.text };
    }
  }
}
