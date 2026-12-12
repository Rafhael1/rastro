-- Sincronização: a chave fica neste dispositivo; o servidor guarda apenas dados cifrados.
CREATE TABLE sync_account (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    sync_key TEXT NOT NULL,
    cursor INTEGER NOT NULL DEFAULT 0,
    synced_at INTEGER
) STRICT;

-- `base` guarda a última versão sincronizada para a mesclagem em três vias.
CREATE TABLE sync_state (
    kind TEXT NOT NULL CHECK (kind IN ('day', 'report')),
    id TEXT NOT NULL,
    rev INTEGER NOT NULL DEFAULT 0,
    base TEXT,
    dirty INTEGER NOT NULL DEFAULT 0 CHECK (dirty IN (0, 1)),
    PRIMARY KEY (kind, id)
) STRICT;
