import { newTask, shiftDate, today } from '/app.js';
import { validAttachments } from '/attachments.js';

const storageKey = 'rastro.diario.v1';

function sampleDays() {
  const previous = shiftDate(today, -1);
  return {
    [today]: {
      notes: 'Ficou combinado que vamos validar o fluxo com três pessoas.\n\nAinda precisamos simplificar as permissões. A validação depende da lista que a Ana vai enviar.',
      tasks: [
        newTask('Revisar o fluxo de onboarding', 'Produto'),
        newTask('Preparar os cenários de validação', 'Design'),
        newTask('Registrar o feedback sobre a navegação', 'Produto', 'done'),
      ],
    },
    [previous]: {
      notes: 'Revisamos a proposta do fluxo. O resumo da reunião ainda precisa da revisão final.',
      tasks: [
        { ...newTask('Enviar o resumo da reunião para o time', 'Alinhamento'), deferrals: 3 },
        { ...newTask('Aguardar a lista de participantes da Ana', 'Validação', 'blocked'),
          blockedOn: previous, blockerReason: 'A Ana ficou de enviar a lista de participantes.', reviewOn: today },
        newTask('Revisar a proposta de onboarding', 'Design', 'done'),
      ],
    },
    [shiftDate(today, -2)]: {
      notes: 'Organizei os feedbacks do onboarding e identifiquei as dúvidas mais recorrentes.',
      tasks: [newTask('Agrupar feedbacks do onboarding', 'Produto', 'done')],
    },
  };
}

export function initializeStorage(diary, showStatus) {
  async function flush() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(diary));
      showStatus('saved');
    } catch (error) {
      showStatus(error.name === 'QuotaExceededError' ? 'full' : 'error');
      throw error;
    }
  }

  return {
    async load() {
      showStatus('loading');
      const saved = localStorage.getItem(storageKey);
      Object.assign(diary, saved === null ? sampleDays() : JSON.parse(saved));
      await flush();
    },
    async importFile(file) {
      const entries = JSON.parse(await file.text());
      if (!entries || Array.isArray(entries) || typeof entries !== 'object' || Object.entries(entries).some(([key, day]) =>
        !/^\d{4}-\d{2}-\d{2}$/.test(key) || typeof day?.notes !== 'string' || !Array.isArray(day.tasks)
        || !validAttachments(day.attachments) || day.tasks.some((task) => !task || !validAttachments(task.attachments)))) {
        throw new Error('Diário inválido.');
      }
      Object.assign(diary, entries);
      await flush();
    },
    flush,
  };
}

export async function runIntelligence(mode, context, signal) {
  const response = await fetch('/api/intelligence', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode, context }),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

export const embeddingDestination = 'ao Ollama local';

let profileRequest;
export function embeddingProfile() {
  return profileRequest ??= fetch('/api/embeddings').then((response) => response.json());
}

export async function embedTexts(texts, signal) {
  const response = await fetch('/api/embeddings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ texts }),
    signal,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result.vectors;
}

const reportsKey = 'rastro.relatorios.v1';

function storedReports() {
  return JSON.parse(localStorage.getItem(reportsKey) ?? '[]');
}

export async function loadReports() {
  return storedReports().sort((a, b) => b.periodStart.localeCompare(a.periodStart) || b.createdOn.localeCompare(a.createdOn));
}

export async function saveReport(report) {
  localStorage.setItem(reportsKey, JSON.stringify([...storedReports().filter(({ id }) => id !== report.id), report]));
}

export async function deleteReport(id) {
  localStorage.setItem(reportsKey, JSON.stringify(storedReports().filter((report) => report.id !== id)));
}

const subjectsKey = 'rastro.assuntos.v1';

export async function loadSubjects() {
  return JSON.parse(localStorage.getItem(subjectsKey) ?? '[]');
}

export async function saveSubjects(subjects) {
  localStorage.setItem(subjectsKey, JSON.stringify(subjects));
}
