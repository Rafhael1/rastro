import { newTask, shiftDate, today } from '/app.js';
import { createWebStorage } from '/web-storage.js';

export { saveFile } from '/backup.js';
export { loadSubjects, saveSubjects } from '/web-storage.js';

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

let storage;

export function initializeStorage(diary, showStatus) {
  storage = createWebStorage(diary, showStatus);
  const { flush, canImport, importFile } = storage;
  return { load: () => storage.load(sampleDays), flush, canImport, importFile };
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

export const loadReports = () => storage.loadReports();
export const saveReport = (report) => storage.saveReport(report);
export const deleteReport = (id) => storage.deleteReport(id);
