/*
 * Armazenamento das versões web no IndexedDB `rastro.diario`: um registro por dia, um por resumo
 * salvo e o estado da sincronização. `saved` espelha o que o banco guarda; os dias ficam em texto
 * JSON, para gravar só os que mudaram.
 *
 * Migração do localStorage: com o banco vazio, os registros antigos entram todos na primeira
 * transação, junto com o que mais ela gravar. Uma chave antiga só é removida quando o banco guarda
 * exatamente o conteúdo dela. Assim, uma queda antes do fim da transação repete a migração, e uma
 * queda entre a transação e a remoção só remove as cópias na abertura seguinte. Com o banco já
 * preenchido, ele prevalece: uma cópia diferente (gravada por uma aba da versão antiga) não é lida
 * nem apagada.
 */

import { isEmptyDay, NOT_EMPTY, parseBackup } from './backup.js';

/** @typedef {'loading' | 'saving' | 'saved' | 'error' | 'full'} SaveStatus */
/** @typedef {'days' | 'reports' | 'states' | 'account'} StoreName */
/** Um valor `undefined` remove o registro. @typedef {[store: StoreName, key: string, value: any]} Operation */
/** `committed` roda junto com a atualização da memória, sem espaço para uma edição no meio.
 * @typedef {{ operations: Operation[], committed?: () => void }} Change */

/** @type {StoreName[]} */
const stores = ['days', 'reports', 'states', 'account'];
const strings = (entries) => Object.entries(entries).map(([key, value]) => [key, JSON.stringify(value)]);
/** Como cada chave antiga vira registros do banco. @type {Record<string, (value: any) => Operation[]>} */
const legacyKeys = {
  'rastro.diario.v1': (days) => strings(days).map(([key, text]) => ['days', key, text]),
  'rastro.relatorios.v1': (reports) => reports.map((report) => ['reports', report.id, report]),
  'rastro.sync.estado.v1': (states) => Object.entries(states).map(([key, state]) => ['states', key, state]),
  'rastro.sync.conta.v1': (account) => [['account', 'account', account]],
};

/** @returns {[string, Operation[]][]} */
function readLegacy() {
  return Object.entries(legacyKeys)
    .map(([key, convert]) => [key, JSON.parse(localStorage.getItem(key) ?? 'null'), convert])
    .filter(([, value]) => value)
    .map(([key, value, convert]) => [key, convert(value)]);
}

// As linhas do tempo continuam no localStorage.
const subjectsKey = 'rastro.assuntos.v1';
/** Presente só durante uma importação, para desfazer as linhas do tempo se a página cair no meio. */
const importingKey = 'rastro.importando';

/** @returns {Promise<any[]>} */
export async function loadSubjects() {
  return JSON.parse(localStorage.getItem(subjectsKey) ?? '[]');
}

/** @param {any[]} subjects */
export async function saveSubjects(subjects) {
  localStorage.setItem(subjectsKey, JSON.stringify(subjects));
}

const isBlank = (day) => !day.notes && !day.tasks.length && !day.closing && !day.attachments?.length;

/** @param {Record<string, any>} diary @param {(status: SaveStatus) => void} showStatus */
export function createWebStorage(diary, showStatus) {
  /** @type {Record<StoreName, Map<string, any>>} */
  let saved = { days: new Map(), reports: new Map(), states: new Map(), account: new Map() };
  /** Registros que estão em `saved` e o banco ainda não recebeu. @type {Operation[]} */
  let missing = [];
  /** Dias de exemplo na tela, em texto JSON. Só são gravados quando algum deles muda. */
  let samples = new Map();
  let opening;
  let queue = Promise.resolve();
  let writing = 0;
  let inFlight;

  const operationsOf = (records) => stores.flatMap((store) => [...records[store]].map(([key, value]) => [store, key, value]));

  function database() {
    return opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('rastro.diario', 1);
      request.onupgradeneeded = () => stores.forEach((store) => request.result.createObjectStore(store));
      request.onsuccess = () => {
        // O navegador fecha o banco ao limpar os dados do site: a próxima gravação o reabre e envia tudo.
        request.result.onclose = () => {
          opening = undefined;
          missing = operationsOf(saved);
        };
        resolve(request.result);
      };
      request.onerror = () => {
        opening = undefined;
        reject(request.error);
      };
    });
  }

  async function readAll() {
    const tx = (await database()).transaction(stores, 'readonly');
    const requests = stores.map((store) => [store, tx.objectStore(store).getAllKeys(), tx.objectStore(store).getAll()]);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onabort = () => reject(tx.error);
    });
    return Object.fromEntries(requests.map(([store, keys, values]) =>
      [store, new Map(keys.result.map((key, index) => [key, values.result[index]]))]));
  }

  /** Só termina quando o navegador confirma a transação. @param {Operation[]} operations */
  async function write(operations) {
    try {
      // A migração apaga as cópias antigas em seguida, por isso espera a gravação em disco.
      const tx = (await database()).transaction(stores, 'readwrite', { durability: missing.length ? 'strict' : 'default' });
      await new Promise((resolve, reject) => {
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error);
        for (const [store, key, value] of operations) {
          if (value === undefined) tx.objectStore(store).delete(key);
          else tx.objectStore(store).put(value, key);
        }
      });
    } catch (error) {
      throw new Error(error?.name === 'QuotaExceededError'
        ? 'O armazenamento deste navegador está cheio. Remova anexos e tente de novo.'
        : 'Não foi possível gravar neste navegador. Tente novamente.', { cause: error });
    }
  }

  /** Remove cada chave antiga cujo conteúdo inteiro está entre os registros do banco. @param {Operation[]} records */
  function removeLegacy(records) {
    const stored = new Set(records.map((record) => JSON.stringify(record)));
    for (const [key, operations] of readLegacy()) {
      if (operations.every((record) => stored.has(JSON.stringify(record)))) {
        localStorage.removeItem(key);
      } else {
        console.warn('A cópia antiga ' + key + ' difere do diário atual e foi mantida.');
      }
    }
  }

  /**
   * Grava em uma única transação, uma por vez. `change` é síncrona e lê a memória já em dia com as
   * gravações anteriores; a memória só muda depois que a transação termina.
   * @param {() => Change} change
   */
  async function update(change) {
    writing++;
    const run = queue.then(async () => {
      const { operations, committed } = change();
      const late = missing;
      if (late.length || operations.length) {
        // Só a última versão de cada registro: um anexo já removido não pode ocupar a cota de novo.
        await write([...new Map([...late, ...operations].map((item) => [item[0] + '/' + item[1], item])).values()]);
      }
      for (const [store, key, value] of operations) {
        if (value === undefined) saved[store].delete(key);
        else saved[store].set(key, value);
      }
      if (late.length) {
        missing = [];
        removeLegacy(late);
      }
      committed?.();
      return operations.length;
    });
    queue = run.then(() => {}, () => {});
    try {
      return await run;
    } finally {
      writing--;
    }
  }

  /** Nada gravado e, na tela, só dias em branco ou os exemplos intactos. */
  function untouched() {
    return !saved.days.size && Object.entries(diary).every(([date, day]) =>
      samples.has(date) ? JSON.stringify(day) === samples.get(date) : isBlank(day));
  }

  /** Dias da tela que diferem do banco. Um dia só visitado, ainda em branco, não é gravado. */
  function changedDays() {
    /** @type {Operation[]} */
    const changes = [];
    if (untouched()) return changes;
    for (const [date, day] of Object.entries(diary)) {
      const previous = saved.days.get(date);
      if (previous === undefined && isBlank(day) && !samples.has(date)) continue;
      const text = JSON.stringify(day);
      if (text !== previous) changes.push(['days', date, text]);
    }
    return changes;
  }

  async function writeChanges() {
    // Repete enquanto houver edições feitas durante a gravação anterior.
    while (await update(() => {
      const operations = changedDays();
      if (operations.length || missing.length) showStatus('saving');
      return { operations };
    }));
  }

  function flush() {
    inFlight ??= writeChanges().then(
      () => {
        showStatus('saved');
        document.dispatchEvent(new Event('rastro:saved'));
      },
      (error) => {
        showStatus(error.cause?.name === 'QuotaExceededError' ? 'full' : 'error');
        throw error;
      },
    ).finally(() => { inFlight = undefined; });
    return inFlight;
  }

  const hasNoRecords = () => !saved.reports.size && (untouched() || Object.values(diary).every(isEmptyDay));

  /** Se um backup pode entrar: nenhum registro, resumo salvo ou linha do tempo. */
  async function canImport() {
    return hasNoRecords() && !(await loadSubjects()).length;
  }

  async function undoImport() {
    await saveSubjects([]);
    localStorage.removeItem(importingKey);
  }

  /** Importa um backup inteiro ou nada. @param {File} file */
  async function importFile(file) {
    const { days, reports, subjects } = parseBackup(await file.text());
    if (!await canImport()) throw new Error(NOT_EMPTY);
    // As linhas do tempo vão primeiro porque são fáceis de desfazer se o banco recusar o resto.
    localStorage.setItem(importingKey, 'sim');
    try {
      await saveSubjects(subjects).catch((error) => {
        throw new Error('As linhas do tempo do backup não cabem neste navegador. Nada foi importado.', { cause: error });
      });
      await update(() => {
        if (!hasNoRecords()) throw new Error(NOT_EMPTY);
        return {
          operations: [...strings(days).map(([date, text]) => ['days', date, text]), ...reports.map((report) => ['reports', report.id, report])],
          committed() {
            for (const date of samples.keys()) if (!saved.days.has(date)) delete diary[date];
            samples = new Map();
            Object.assign(diary, days);
          },
        };
      });
    } catch (error) {
      await undoImport();
      throw error;
    }
    localStorage.removeItem(importingKey);
    await flush();
  }

  window.addEventListener('beforeunload', (event) => {
    if (writing || missing.length || changedDays().length) event.preventDefault();
  });

  return {
    /** Conteúdo gravado: dias em texto JSON; resumos, revisões e conta como objetos. */
    get saved() { return saved; },
    update,
    flush,
    canImport,
    importFile,

    /** Abre o diário. Um navegador novo mostra os dias de `sample()`, quando informado. */
    async load(sample = () => ({})) {
      showStatus('loading');
      saved = await readAll();
      const records = operationsOf(saved);
      if (records.length) {
        removeLegacy(records);
      } else {
        missing = readLegacy().flatMap(([, operations]) => operations);
        for (const [store, key, value] of missing) saved[store].set(key, value);
      }
      for (const [date, text] of saved.days) diary[date] = JSON.parse(text);
      if (localStorage.getItem(importingKey)) {
        if (hasNoRecords()) await undoImport();
        else localStorage.removeItem(importingKey);
      }
      if (!saved.days.size) {
        Object.assign(diary, sample());
        samples = new Map(strings(diary));
      }
      // Se a gravação falhar, o diário abre com o aviso e Tentar salvar repete a migração.
      await flush().catch(() => {});
    },

    async loadReports() {
      return structuredClone([...saved.reports.values()])
        .sort((a, b) => b.periodStart.localeCompare(a.periodStart) || b.createdOn.localeCompare(a.createdOn));
    },

    async saveReport(report) {
      const copy = structuredClone(report);
      await update(() => ({ operations: [['reports', copy.id, copy]] }));
    },

    /** @param {string} id */
    async deleteReport(id) {
      await update(() => ({ operations: [['reports', id, undefined]] }));
    },
  };
}

/** @typedef {ReturnType<typeof createWebStorage>} WebStorage */
