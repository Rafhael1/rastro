/*
 * Revisão da memória (consolidação periódica), sem dependência da interface.
 *
 * Regras locais encontram assuntos parados. O modo `consolidate` propõe resumos novos, junções de
 * registros duplicados e causas de bloqueio recorrentes. Cada proposta é validada contra o que foi
 * enviado e só é aplicada com a confirmação do usuário.
 */
import { fold, hasOrigin } from './subjects.js';

/** Dias sem entradas a partir dos quais um assunto é proposto para arquivar. */
export const STALE_DAYS = 30;
/** Janela das tarefas bloqueadas ou aguardando enviadas para encontrar causas recorrentes. */
export const BLOCKER_DAYS = 56;
/** Dias desde a última revisão a partir dos quais o Bico lembra de revisar. */
export const REVIEW_DAYS = 7;

const SUBJECTS = 24;
const ENTRIES = 4;
const TASKS = 40;
/** Tamanho máximo do contexto, abaixo do limite de 50.000 caracteres das ações de IA. */
const BUDGET = 45_000;

const clip = (text, size) => (text.length > size ? text.slice(0, size - 1) + '…' : text);
export const lastActivity = (subject) => subject.timeline.at(-1)?.on ?? subject.updatedOn;

/** Assuntos ativos sem entradas desde `since`. Pessoas não são arquivadas por falta de novidades. */
export function staleSubjects(subjects, since) {
  return subjects.filter((subject) => subject.status === 'active' && subject.kind !== 'person' && lastActivity(subject) < since);
}

/** Se a revisão está pendente: há registros ativos e a última revisão (ou o registro mais antigo) passou de `since`. */
export function reviewDue(subjects, lastReview, since) {
  const active = subjects.filter(({ status }) => status === 'active');
  if (!active.length) return false;
  const reference = lastReview ?? active.map(({ createdOn }) => createdOn).sort()[0];
  return reference <= since;
}

/**
 * Tarefas bloqueadas desde `since` ou aguardando em dias desde `since`, das mais recentes para as mais antigas.
 * Ficam de fora as cópias deixadas ao levar a tarefa para outro dia e as de bloqueios já tratados (`handled`).
 */
function blockerTasks(days, since, handled) {
  return Object.entries(days).flatMap(([date, day]) => day.tasks
    .filter((task) => task.status !== 'moved' && !handled.has(fold(task.title)))
    .filter((task) => (task.blockedOn ?? '') >= since || (task.status === 'waiting' && date >= since))
    .map((task) => ({ date, task })))
    .sort((a, b) => (b.task.blockedOn ?? b.date).localeCompare(a.task.blockedOn ?? a.date))
    .slice(0, TASKS);
}

/**
 * Monta o pedido do modo `consolidate`. Devolve `sent` (os itens por id, para validar a resposta)
 * e `context`. Sem registros e com menos de três tarefas, não há o que revisar com a IA.
 */
export function reviewRequest(subjects, days, { today, blockersSince, handled = new Set() }) {
  let active = subjects.filter(({ status }) => status === 'active')
    .sort((a, b) => lastActivity(b).localeCompare(lastActivity(a))).slice(0, SUBJECTS);
  const found = blockerTasks(days, blockersSince, handled);
  const tasks = found.length >= 3 ? found : [];
  for (;;) {
    const entries = [];
    const sentSubjects = active.map((subject, index) => {
      const recent = subject.timeline.filter((entry) => hasOrigin(entry, days)).slice(-ENTRIES)
        .map((entry) => { entries.push({ subject, entry }); return { id: 'E' + entries.length, on: entry.on, text: clip(entry.text, 200) }; });
      return {
        id: 'S' + (index + 1),
        kind: subject.kind ?? 'subject',
        name: subject.name,
        aliases: subject.aliases,
        role: subject.role ?? '',
        summary: clip(subject.summary?.text ?? '', 400),
        summaryAsOf: subject.summary?.asOf ?? '',
        newSinceSummary: subject.timeline.some((entry) => entry.on > (subject.summary?.asOf ?? '')),
        entries: recent,
      };
    });
    const context = {
      today,
      subjects: sentSubjects,
      tasks: tasks.map(({ date, task }, index) => ({
        id: 'T' + (index + 1), date, title: task.title, status: task.status, person: task.person ?? '',
        reason: task.blockerReason ?? '', project: task.project ?? '', blockedOn: task.blockedOn ?? '',
      })),
    };
    if (JSON.stringify(context).length <= BUDGET || !active.length) {
      return { sent: { subjects: active, entries, tasks }, context, empty: !active.length && !tasks.length };
    }
    active = active.slice(0, -1);
  }
}

/** Chaves estáveis das propostas, para o aprendizado não mostrar de novo uma dispensada. */
export function proposalKey(proposal) {
  if (proposal.kind === 'archive') return ['archive', proposal.subject.id, lastActivity(proposal.subject)].join('|');
  if (proposal.kind === 'merge') return ['merge', proposal.from.id, proposal.into.id].join('|');
  if (proposal.kind === 'blocker') return ['blocker', ...proposal.tasks.map(({ task }) => task.id).sort()].join('|');
  return ['summary', proposal.subject.id, fold(proposal.text)].join('|');
}

/**
 * Valida a resposta do modo `consolidate` contra o que foi enviado em `sent`. Devolve as propostas
 * válidas e quantas foram descartadas.
 */
export function reviewFrom(raw, sent) {
  const ref = (prefix, items, id) => {
    const match = new RegExp('^' + prefix + '([1-9]\\d*)$').exec(id);
    return match ? items[Number(match[1]) - 1] : undefined;
  };
  const proposals = [];
  let discarded = 0;

  const summarized = new Set();
  for (const item of raw.summaries) {
    const subject = ref('S', sent.subjects, item.subject);
    const text = item.text.trim().slice(0, 2000);
    const cited = [...new Set(item.entries)].map((id) => ref('E', sent.entries, id));
    if (!subject || summarized.has(subject) || !text || !cited.length || cited.some((found) => found?.subject !== subject)
      || fold(text) === fold(subject.summary?.text ?? '')) {
      discarded += 1;
      continue;
    }
    summarized.add(subject);
    const sources = [...new Map(cited.flatMap(({ entry }) => entry.sources).map((source) => [source.date + '|' + source.quote, source])).values()];
    proposals.push({ kind: 'summary', subject, text, sources });
  }

  const merged = new Set();
  for (const item of raw.merges) {
    const into = ref('S', sent.subjects, item.into);
    const from = ref('S', sent.subjects, item.from);
    if (!into || !from || into === from || into.kind !== from.kind || merged.has(into) || merged.has(from)) {
      discarded += 1;
      continue;
    }
    merged.add(into).add(from);
    proposals.push({ kind: 'merge', into, from, reason: item.reason.trim().slice(0, 300) });
  }

  const blocked = new Set();
  for (const item of raw.blockers) {
    const tasks = [...new Set(item.tasks)].map((id) => ref('T', sent.tasks, id));
    const title = item.title.trim().slice(0, 100);
    if (tasks.length < 3 || tasks.some((found) => !found || blocked.has(found)) || !title) {
      discarded += 1;
      continue;
    }
    for (const found of tasks) blocked.add(found);
    proposals.push({ kind: 'blocker', cause: item.cause.trim().slice(0, 200), title, tasks });
  }
  return { proposals, discarded };
}
