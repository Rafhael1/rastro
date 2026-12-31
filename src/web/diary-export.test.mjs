import test from 'node:test';
import assert from 'node:assert/strict';
import { backupText, periodMarkdown } from '../../diary-export.js';

const file = { name: 'plano.pdf', type: 'application/pdf', data: 'c2VncmVkbw==' };
const days = {
  '2026-01-31': { notes: 'Fora do período', tasks: [] },
  '2026-02-01': {
    notes: '# Reunião\nPrimeira linha\nSegunda <linha>\n• item\n  • subitem\nDepois da lista\n---',
    attachments: [file],
    tasks: [
      { id: 'a', title: 'Enviar proposta', category: 'Vendas', project: 'Alfa', status: 'done', completedOn: '2026-02-02', attachments: [file] },
      { id: 'b', title: 'Lista', category: '', status: 'waiting', person: 'Ana', reviewOn: '2026-02-05' },
      { id: 'c', title: 'Acesso', category: '', status: 'blocked', blockedOn: '2026-02-01', blockerReason: 'Falta a senha' },
      { id: 'd', title: 'Adiada', category: '', status: 'moved', movedTo: '2026-02-03' },
    ],
    closing: [{ kind: 'decision', text: 'Decidimos esperar.', context: 'Custo menor', revisitOn: '2026-03-01' }, { kind: 'task', text: 'Lista' }],
  },
  '2026-02-02': { notes: ' ', tasks: [] },
  '2026-02-04': { notes: '', tasks: [] },
};

test('o Markdown traz só o período, com tarefas, decisões e anexos por nome', () => {
  assert.equal(periodMarkdown(days, '2026-02-01', '2026-02-28'), `# Diário de 01/02/2026 a 28/02/2026

## Domingo, 1 de fevereiro de 2026

### Anotações

\\# Reunião  
Primeira linha  
Segunda \\<linha>
- item
  - subitem

Depois da lista  
\\---

Anexos: plano.pdf

### Tarefas

- [x] Enviar proposta
  - Concluída em 02/02/2026 · Projeto: Alfa · Assunto: Vendas · Anexos: plano.pdf
- [ ] Lista
  - Aguardando · Pessoa: Ana · Cobrar em 05/02/2026
- [ ] Acesso
  - Bloqueada desde 01/02/2026 · Motivo: Falta a senha
- [ ] Adiada
  - Reprogramada para 03/02/2026

### Decisões

- Decidimos esperar.
  - Por quê: Custo menor
  - Revisar em 01/03/2026
`);
});

test('período sem registros não gera arquivo', () => {
  assert.equal(periodMarkdown(days, '2026-02-02', '2026-02-02'), '');
});

test('o backup preserva os registros e deixa dias vazios de fora', () => {
  const reports = [{ id: 'r' }];
  const subjects = [{ id: 's' }];
  const backup = JSON.parse(backupText({ days, reports, subjects, exportedOn: '2026-02-03' }));
  assert.deepEqual(Object.keys(backup), ['format', 'version', 'exportedOn', 'days', 'reports', 'subjects']);
  assert.deepEqual([backup.format, backup.version, backup.exportedOn], ['rastro-backup', 1, '2026-02-03']);
  assert.deepEqual(Object.keys(backup.days), ['2026-01-31', '2026-02-01', '2026-02-02']);
  assert.deepEqual(backup.days['2026-02-01'], days['2026-02-01']);
  assert.deepEqual([backup.reports, backup.subjects], [reports, subjects]);
});

test('o Markdown inclui anotação de conclusão apenas em tarefas concluídas', () => {
  const withNotes = {
    '2026-02-03': {
      notes: '',
      tasks: [
        {
          id: 'e',
          title: 'Publicar guia',
          category: 'Docs',
          project: 'Portal',
          status: 'done',
          completedOn: '2026-02-03',
          completionNote: '  Primeira linha\nSegunda <linha>  ',
        },
        {
          id: 'f',
          title: 'Revisar envio',
          category: '',
          status: 'open',
          completionNote: 'Não deve aparecer',
        },
        {
          id: 'g',
          title: 'Sem anotação útil',
          category: '',
          status: 'done',
          completedOn: '2026-02-03',
          completionNote: '   \n\t  ',
        },
      ],
    },
  };
  const md = periodMarkdown(withNotes, '2026-02-03', '2026-02-03');
  assert.match(md, /- \[x\] Publicar guia\n  - Concluída em 03\/02\/2026 · Anotação: Primeira linha Segunda \\<linha> · Projeto: Portal · Assunto: Docs/);
  assert.doesNotMatch(md, /Não deve aparecer/);
  assert.match(md, /- \[x\] Sem anotação útil\n  - Concluída em 03\/02\/2026$/m);
});
