//! Sincronização entre dispositivos com uma chave gerada no próprio aplicativo.
//!
//! A chave deriva três valores: o identificador público do cofre, o token enviado ao
//! serviço e a chave de cifra, que nunca sai do dispositivo. O serviço guarda apenas
//! registros cifrados (um por dia e um por resumo salvo) e um número de revisão.

use std::{
    collections::{BTreeMap, HashSet},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    Key, XChaCha20Poly1305, XNonce,
};
use data_encoding::{BASE32_NOPAD, BASE64, HEXLOWER};
use hkdf::Hkdf;
use reqwest::{redirect::Policy, Client, Method, RequestBuilder, StatusCode};
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Sha256;
use tauri::{async_runtime::Mutex, State};

use crate::diary::{read_days, write_days, Database, Diary};
use crate::reports::{read_report, upsert_report, Report};

/// Endereço do serviço definido na compilação. Sem ele, a sincronização fica indisponível.
const SERVICE_URL: Option<&str> = option_env!("RASTRO_SYNC_URL");
const PREFIX: &str = "RSTR";
const KEY_BYTES: usize = 20;
const MAX_RECORD_BYTES: usize = 16 * 1024 * 1024;
const MAX_BATCH_BYTES: usize = 8 * 1024 * 1024;
const MAX_BATCH_RECORDS: usize = 99;
const ROUNDS: usize = 4;
const NOTES_SEPARATOR: &str = "\n\n— Anotações mescladas de dois dispositivos —\n";

const STORAGE: &str = "Não foi possível ler ou gravar a sincronização no diário local.";
const OFFLINE: &str =
    "Não foi possível falar com o serviço de sincronização. Confira a conexão e use Sincronizar agora.";
const REJECTED: &str = "O serviço não aceitou esta chave. Ela pode ter sido trocada em outro computador ou os dados da nuvem foram apagados. Desconecte este computador e conecte-o com a chave atual.";
const UNAVAILABLE: &str = "A sincronização não está disponível nesta versão do Rastro.";

type BoxError = Box<dyn std::error::Error>;

// ---------------------------------------------------------------- chave e cifra

pub struct Keys {
    vault_id: String,
    auth_token: String,
    cipher: XChaCha20Poly1305,
}

fn random<const N: usize>() -> [u8; N] {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).expect("gerador aleatório do sistema indisponível");
    bytes
}

/// `RSTR-XXXX-…`: 160 bits em base32, em grupos de quatro caracteres.
fn format_key(bytes: &[u8; KEY_BYTES]) -> String {
    let encoded = BASE32_NOPAD.encode(bytes);
    let groups: Vec<&str> = encoded
        .as_bytes()
        .chunks(4)
        .map(|chunk| std::str::from_utf8(chunk).expect("base32 é ASCII"))
        .collect();
    format!("{PREFIX}-{}", groups.join("-"))
}

fn parse_key(key: &str) -> Result<[u8; KEY_BYTES], String> {
    let compact: String = key
        .chars()
        .filter(|char| !char.is_whitespace() && *char != '-')
        .collect::<String>()
        .to_ascii_uppercase();
    let body = compact
        .strip_prefix(PREFIX)
        .ok_or("A chave de sincronização começa com RSTR-.")?;
    BASE32_NOPAD
        .decode(body.as_bytes())
        .ok()
        .and_then(|bytes| bytes.try_into().ok())
        .ok_or_else(|| "Chave de sincronização inválida. Confira os caracteres digitados.".into())
}

#[path = "sync_notes.rs"]
pub mod notes;

impl Keys {
    fn derive(key: &str) -> Result<Self, String> {
        Self::with_salt(key, b"rastro-sync-v1")
    }

    fn with_salt(key: &str, salt: &[u8]) -> Result<Self, String> {
        let secret = parse_key(key)?;
        let hkdf = Hkdf::<Sha256>::new(Some(salt), &secret);
        let mut vault = [0; 16];
        let mut auth = [0; 32];
        let mut encryption = Key::default();
        for (info, output) in [
            (&b"vault"[..], &mut vault[..]),
            (b"auth", &mut auth[..]),
            (b"encrypt", encryption.as_mut_slice()),
        ] {
            hkdf.expand(info, output).expect("tamanho de saída válido");
        }
        Ok(Self {
            vault_id: HEXLOWER.encode(&vault),
            auth_token: HEXLOWER.encode(&auth),
            cipher: XChaCha20Poly1305::new(&encryption),
        })
    }

    /// O contexto autenticado impede trocar um registro cifrado por outro do mesmo cofre.
    fn context(&self, kind: &str, id: &str) -> Vec<u8> {
        format!("{}|{kind}|{id}", self.vault_id).into_bytes()
    }

    fn encrypt(&self, kind: &str, id: &str, plaintext: &str) -> (String, String) {
        let nonce: [u8; 24] = random();
        let aad = self.context(kind, id);
        let ciphertext = self
            .cipher
            .encrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: plaintext.as_bytes(),
                    aad: &aad,
                },
            )
            .expect("cifra de tamanho aceito");
        (BASE64.encode(&nonce), BASE64.encode(&ciphertext))
    }

    fn decrypt(&self, kind: &str, id: &str, nonce: &str, payload: &str) -> Result<Value, String> {
        const DAMAGED: &str =
            "Um registro sincronizado não pôde ser aberto com esta chave. Confira a chave usada.";
        let nonce = BASE64.decode(nonce.as_bytes()).map_err(|_| DAMAGED)?;
        let ciphertext = BASE64.decode(payload.as_bytes()).map_err(|_| DAMAGED)?;
        if nonce.len() != 24 {
            return Err(DAMAGED.into());
        }
        let aad = self.context(kind, id);
        let plaintext = self
            .cipher
            .decrypt(
                XNonce::from_slice(&nonce),
                Payload {
                    msg: &ciphertext,
                    aad: &aad,
                },
            )
            .map_err(|_| DAMAGED)?;
        serde_json::from_slice(&plaintext).map_err(|_| DAMAGED.into())
    }
}

// ---------------------------------------------------------------- mesclagem

fn field(value: &Value, name: &str) -> Value {
    value.get(name).cloned().unwrap_or(Value::Null)
}

/// Lado que mudou em relação à base, ou `None` quando os dois mudaram de forma diferente.
fn pick<'a>(base: Option<&Value>, local: &'a Value, remote: &'a Value) -> Option<&'a Value> {
    if local == remote || base == Some(local) {
        Some(remote)
    } else if base == Some(remote) {
        Some(local)
    } else {
        None
    }
}

fn merge_notes(base: Option<&Value>, local: &Value, remote: &Value) -> Value {
    if let Some(chosen) = pick(base, local, remote) {
        return chosen.clone();
    }
    match (local.as_str().unwrap_or(""), remote.as_str().unwrap_or("")) {
        ("", _) => remote.clone(),
        (_, "") => local.clone(),
        (local, remote) => Value::String(format!("{remote}{NOTES_SEPARATOR}{local}")),
    }
}

fn merge_attachments(base: Option<&Value>, local: &Value, remote: &Value) -> Value {
    if let Some(chosen) = pick(base, local, remote) {
        return chosen.clone();
    }
    let mut merged: Vec<Value> = remote.as_array().cloned().unwrap_or_default();
    for item in local.as_array().into_iter().flatten() {
        if !merged.contains(item) {
            merged.push(item.clone());
        }
    }
    Value::Array(merged)
}

fn tasks_by_id(value: &Value) -> BTreeMap<String, Value> {
    value
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|task| Some((task.get("id")?.as_str()?.to_string(), task.clone())))
        .collect()
}

/// Mescla tarefas pelo ID. A ordem remota vem primeiro e as novas deste dispositivo depois.
fn merge_tasks(base: Option<&Value>, local: &Value, remote: &Value) -> Value {
    let base = base.map(tasks_by_id).unwrap_or_default();
    let local_tasks = tasks_by_id(local);
    let remote_ids: HashSet<String> = tasks_by_id(remote).into_keys().collect();
    let mut merged = Vec::new();
    for task in remote.as_array().into_iter().flatten() {
        let id = task["id"].as_str().unwrap_or_default();
        match (local_tasks.get(id), base.get(id)) {
            // Mudou nos dois lados: a versão remota prevalece.
            (Some(local), base) => merged.push(pick(base, local, task).unwrap_or(task).clone()),
            // Excluída aqui e intocada lá: a exclusão vale.
            (None, Some(base)) if base == task => {}
            (None, _) => merged.push(task.clone()),
        }
    }
    for task in local.as_array().into_iter().flatten() {
        let id = task["id"].as_str().unwrap_or_default();
        if remote_ids.contains(id) {
            continue;
        }
        match base.get(id) {
            // Excluída lá e intocada aqui: a exclusão vale.
            Some(base) if base == task => {}
            _ => merged.push(task.clone()),
        }
    }
    Value::Array(merged)
}

pub(crate) fn merge_day(base: Option<&Value>, local: &Value, remote: &Value) -> Value {
    let base_field = |name| base.map(|base| field(base, name));
    let parts = |name| (base_field(name), field(local, name), field(remote, name));

    let (base_notes, local_notes, remote_notes) = parts("notes");
    let (base_files, local_files, remote_files) = parts("attachments");
    let (base_tasks, local_tasks, remote_tasks) = parts("tasks");
    let (base_closing, local_closing, remote_closing) = parts("closing");
    let closing = pick(base_closing.as_ref(), &local_closing, &remote_closing)
        .unwrap_or(&remote_closing)
        .clone();

    let mut day = json!({
        "notes": merge_notes(base_notes.as_ref(), &local_notes, &remote_notes),
        "attachments": merge_attachments(base_files.as_ref(), &local_files, &remote_files),
        "tasks": merge_tasks(base_tasks.as_ref(), &local_tasks, &remote_tasks),
    });
    if !closing.is_null() {
        day["closing"] = closing;
    }
    day
}

// ---------------------------------------------------------------- estado local

/// Marca registros para envio, apenas quando a sincronização está ativa.
pub(crate) fn mark_dirty(
    connection: &Connection,
    kind: &str,
    ids: &[String],
) -> rusqlite::Result<()> {
    if !connection.query_row("SELECT EXISTS(SELECT 1 FROM sync_account)", [], |row| {
        row.get(0)
    })? {
        return Ok(());
    }
    let mut statement = connection.prepare_cached(
        "INSERT INTO sync_state (kind, id, dirty) VALUES (?1, ?2, 1)
         ON CONFLICT(kind, id) DO UPDATE SET dirty = 1",
    )?;
    for id in ids {
        statement.execute(params![kind, id])?;
    }
    Ok(())
}

#[derive(Deserialize, Serialize)]
struct RemoteRecord {
    kind: String,
    id: String,
    rev: i64,
    deleted: bool,
    nonce: Option<String>,
    payload: Option<String>,
}

struct Outgoing {
    kind: String,
    id: String,
    base_rev: i64,
    /// Texto enviado; `None` envia a exclusão do resumo.
    plaintext: Option<String>,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changes {
    dates: Vec<String>,
    reports: bool,
}

/// O valor atual do registro neste dispositivo, como a interface o lê.
fn local_value(
    connection: &Connection,
    diary: &Value,
    kind: &str,
    id: &str,
) -> Result<Option<Value>, BoxError> {
    Ok(match kind {
        "day" => diary.get(id).cloned(),
        _ => read_report(connection, id)?
            .map(|text| serde_json::from_str(&text))
            .transpose()?,
    })
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs() as i64)
}

impl Database {
    fn sync_key(&self) -> Result<Option<(String, i64)>, String> {
        self.connection()?
            .query_row(
                "SELECT sync_key, cursor FROM sync_account WHERE id = 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .optional()
            .map_err(|_| STORAGE.into())
    }

    /// Ativa a conta e marca todo o diário para o primeiro envio, sem base para mesclar.
    fn start_account(&self, key: &str) -> Result<(), BoxError> {
        let mut connection = self.connection()?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        transaction.execute_batch(
            "DELETE FROM sync_state;
             INSERT INTO sync_state (kind, id, dirty) SELECT 'day', date, 1 FROM days;
             INSERT INTO sync_state (kind, id, dirty) SELECT 'report', id, 1 FROM reports;",
        )?;
        transaction.execute(
            "INSERT INTO sync_account (id, sync_key, cursor) VALUES (1, ?1, 0)
             ON CONFLICT(id) DO UPDATE SET sync_key = excluded.sync_key, cursor = 0, synced_at = NULL",
            [key],
        )?;
        transaction.commit()?;
        Ok(())
    }

    fn clear_account(&self) -> Result<(), BoxError> {
        self.connection()?
            .execute_batch("DELETE FROM sync_account; DELETE FROM sync_state;")?;
        Ok(())
    }

    /// Aplica uma página recebida. Registros alterados aqui são mesclados e seguem marcados.
    fn apply_remote(
        &self,
        keys: &Keys,
        records: &[RemoteRecord],
        cursor: i64,
    ) -> Result<Changes, String> {
        let incoming = records
            .iter()
            .map(|record| {
                if !matches!(record.kind.as_str(), "day" | "report") {
                    return Err("O serviço enviou um registro desconhecido.".to_string());
                }
                let value = match (&record.nonce, &record.payload, record.deleted) {
                    (_, _, true) => None,
                    (Some(nonce), Some(payload), false) => {
                        Some(keys.decrypt(&record.kind, &record.id, nonce, payload)?)
                    }
                    _ => return Err("O serviço enviou um registro incompleto.".into()),
                };
                Ok((record, value))
            })
            .collect::<Result<Vec<_>, String>>()?;

        let apply = || -> Result<Changes, BoxError> {
            let mut connection = self.connection()?;
            let transaction =
                connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let diary = read_days(&transaction)?;
            let mut changes = Changes::default();
            for (record, remote) in incoming {
                let (kind, id) = (record.kind.as_str(), record.id.as_str());
                let state: Option<(Option<String>, bool)> = transaction
                    .query_row(
                        "SELECT base, dirty FROM sync_state WHERE kind = ?1 AND id = ?2",
                        [kind, id],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )
                    .optional()?;
                let (base, dirty) = state.unwrap_or((None, false));
                let local = local_value(&transaction, &diary, kind, id)?;
                let keep_dirty = dirty && kind == "day";
                let result = match (kind, &remote, &local) {
                    ("day", None, _) => return Err("O serviço enviou a exclusão de um dia.".into()),
                    ("day", Some(remote), Some(local)) if dirty => {
                        let base = base
                            .as_deref()
                            .map(serde_json::from_str::<Value>)
                            .transpose()?;
                        Some(merge_day(base.as_ref(), local, remote))
                    }
                    // Resumos não se mesclam: a versão do serviço prevalece.
                    (_, remote, _) => remote.clone(),
                };
                if result != local {
                    match (kind, &result) {
                        ("day", Some(day)) => {
                            let entry: Diary = serde_json::from_value(Value::Object(
                                [(id.to_string(), day.clone())].into_iter().collect(),
                            ))?;
                            write_days(&transaction, entry)?;
                            changes.dates.push(id.to_string());
                        }
                        (_, Some(report)) => {
                            upsert_report(
                                &transaction,
                                serde_json::from_value::<Report>(report.clone())?,
                            )?;
                            changes.reports = true;
                        }
                        (_, None) => {
                            transaction.execute("DELETE FROM reports WHERE id = ?1", [id])?;
                            changes.reports = true;
                        }
                    }
                }
                transaction.execute(
                    "INSERT INTO sync_state (kind, id, rev, base, dirty) VALUES (?1, ?2, ?3, ?4, ?5)
                     ON CONFLICT(kind, id) DO UPDATE SET rev = excluded.rev, base = excluded.base,
                         dirty = excluded.dirty",
                    params![kind, id, record.rev, remote.as_ref().map(Value::to_string), keep_dirty],
                )?;
            }
            transaction.execute("UPDATE sync_account SET cursor = ?1 WHERE id = 1", [cursor])?;
            transaction.commit()?;
            Ok(changes)
        };
        apply().map_err(|_| STORAGE.into())
    }

    fn outgoing(&self) -> Result<Vec<Outgoing>, String> {
        let collect = || -> Result<Vec<Outgoing>, BoxError> {
            let connection = self.connection()?;
            let diary = read_days(&connection)?;
            let mut statement = connection.prepare(
                "SELECT kind, id, rev FROM sync_state WHERE dirty = 1 ORDER BY kind, id",
            )?;
            let rows = statement
                .query_map([], |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get(2)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<(String, String, i64)>>>()?;
            rows.into_iter()
                .map(|(kind, id, base_rev)| {
                    let plaintext = local_value(&connection, &diary, &kind, &id)?
                        .map(|value| value.to_string());
                    if kind == "day" && plaintext.is_none() {
                        return Err("Dia marcado para envio sem registro local.".into());
                    }
                    Ok(Outgoing {
                        kind,
                        id,
                        base_rev,
                        plaintext,
                    })
                })
                .collect()
        };
        let outgoing = collect().map_err(|_| STORAGE.to_string())?;
        if let Some(large) = outgoing.iter().find(|record| {
            record
                .plaintext
                .as_ref()
                .is_some_and(|text| text.len() > MAX_RECORD_BYTES)
        }) {
            return Err(format!(
                "O registro de {} passa de 16 MB e não pode ser sincronizado. Remova anexos desse dia.",
                large.id
            ));
        }
        Ok(outgoing)
    }

    /// Guarda a revisão aceita. Se o registro mudou durante o envio, continua marcado.
    fn mark_sent(&self, sent: &[(&Outgoing, i64)]) -> Result<(), String> {
        let mark = || -> Result<(), BoxError> {
            let mut connection = self.connection()?;
            let transaction =
                connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let diary = read_days(&transaction)?;
            for (record, rev) in sent {
                let current = local_value(&transaction, &diary, &record.kind, &record.id)?;
                let sent = record
                    .plaintext
                    .as_deref()
                    .map(serde_json::from_str::<Value>)
                    .transpose()?;
                transaction.execute(
                    "UPDATE sync_state SET rev = ?3, base = ?4, dirty = ?5 WHERE kind = ?1 AND id = ?2",
                    params![
                        record.kind,
                        record.id,
                        rev,
                        record.plaintext,
                        current != sent
                    ],
                )?;
            }
            transaction.commit()?;
            Ok(())
        };
        mark().map_err(|_| STORAGE.into())
    }

    fn finish_sync(&self) -> Result<(), String> {
        self.connection()?
            .execute(
                "UPDATE sync_account SET synced_at = ?1 WHERE id = 1",
                [now()],
            )
            .map(|_| ())
            .map_err(|_| STORAGE.into())
    }

    fn status(&self) -> Result<Status, String> {
        let connection = self.connection()?;
        let account = connection
            .query_row(
                "SELECT sync_key, synced_at FROM sync_account WHERE id = 1",
                [],
                |row| Ok((row.get::<_, String>(0)?, row.get::<_, Option<i64>>(1)?)),
            )
            .optional()
            .map_err(|_| STORAGE)?;
        let pending: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM sync_state WHERE dirty = 1",
                [],
                |row| row.get(0),
            )
            .map_err(|_| STORAGE)?;
        Ok(Status {
            available: SERVICE_URL.is_some(),
            key: account.as_ref().map(|(key, _)| key.clone()),
            synced_at: account.and_then(|(_, synced_at)| synced_at),
            pending,
        })
    }
}

// ---------------------------------------------------------------- serviço

#[derive(Deserialize)]
struct Page {
    records: Vec<RemoteRecord>,
    cursor: i64,
    more: bool,
}

#[derive(Deserialize)]
struct PushResult {
    accepted: Vec<Accepted>,
    conflicts: Vec<Value>,
}

#[derive(Deserialize)]
struct Accepted {
    kind: String,
    id: String,
    rev: i64,
}

enum Push {
    Done(PushResult),
    /// Outro dispositivo enviou ao mesmo tempo; é preciso receber de novo.
    Raced,
}

pub struct Remote {
    client: Client,
    base: String,
}

impl Remote {
    fn new(base: &str) -> Self {
        Self {
            client: Client::builder()
                .redirect(Policy::none())
                .timeout(Duration::from_secs(120))
                .build()
                .expect("cliente HTTP"),
            base: base.trim_end_matches('/').to_string(),
        }
    }

    fn request(&self, method: Method, keys: &Keys, path: &str) -> RequestBuilder {
        self.client
            .request(
                method,
                format!("{}/v1/vaults/{}{path}", self.base, keys.vault_id),
            )
            .bearer_auth(&keys.auth_token)
    }

    async fn send(request: RequestBuilder) -> Result<reqwest::Response, String> {
        let response = request.send().await.map_err(|_| OFFLINE)?;
        match response.status() {
            StatusCode::UNAUTHORIZED => Err(REJECTED.into()),
            StatusCode::TOO_MANY_REQUESTS => {
                Err("Muitas chaves criadas a partir desta rede. Tente de novo em uma hora.".into())
            }
            StatusCode::PAYLOAD_TOO_LARGE => {
                Err("O serviço recusou um registro grande demais.".into())
            }
            status if status.is_server_error() => Err(OFFLINE.into()),
            _ => Ok(response),
        }
    }

    async fn create(&self, keys: &Keys) -> Result<(), String> {
        let response = Self::send(self.client.post(format!("{}/v1/vaults", self.base)).json(
            &json!({
                "vaultId": keys.vault_id,
                "authToken": keys.auth_token,
            }),
        ))
        .await?;
        match response.status() {
            StatusCode::CREATED => Ok(()),
            _ => Err("O serviço não criou o cofre de sincronização. Tente novamente.".into()),
        }
    }

    async fn check(&self, keys: &Keys) -> Result<(), String> {
        match Self::send(self.request(Method::GET, keys, ""))
            .await?
            .status()
        {
            StatusCode::NO_CONTENT => Ok(()),
            _ => Err(REJECTED.into()),
        }
    }

    async fn changes(&self, keys: &Keys, since: i64) -> Result<Page, String> {
        let response =
            Self::send(self.request(Method::GET, keys, &format!("/changes?since={since}"))).await?;
        if response.status() != StatusCode::OK {
            return Err(OFFLINE.into());
        }
        response.json().await.map_err(|_| OFFLINE.into())
    }

    async fn push(&self, keys: &Keys, batch: &[&Outgoing]) -> Result<Push, String> {
        let changes: Vec<Value> = batch
            .iter()
            .map(|record| {
                let (nonce, payload) = match &record.plaintext {
                    Some(text) => {
                        let (nonce, payload) = keys.encrypt(&record.kind, &record.id, text);
                        (Some(nonce), Some(payload))
                    }
                    None => (None, None),
                };
                json!({
                    "kind": record.kind, "id": record.id, "baseRev": record.base_rev,
                    "deleted": record.plaintext.is_none(), "nonce": nonce, "payload": payload,
                })
            })
            .collect();
        let response = Self::send(
            self.request(Method::POST, keys, "/push")
                .json(&json!({ "changes": changes })),
        )
        .await?;
        match response.status() {
            StatusCode::OK => Ok(Push::Done(response.json().await.map_err(|_| OFFLINE)?)),
            StatusCode::CONFLICT => Ok(Push::Raced),
            _ => Err(OFFLINE.into()),
        }
    }

    async fn delete(&self, keys: &Keys) -> Result<(), String> {
        match Self::send(self.request(Method::DELETE, keys, ""))
            .await?
            .status()
        {
            StatusCode::NO_CONTENT => Ok(()),
            _ => Err("O serviço não apagou os dados. Tente novamente.".into()),
        }
    }
}

/// Lotes que cabem em uma transação do serviço (99 registros e 8 MB).
fn batches(records: &[Outgoing]) -> Vec<Vec<&Outgoing>> {
    let mut batches: Vec<Vec<&Outgoing>> = vec![];
    let mut size = 0;
    for record in records {
        let bytes = record
            .plaintext
            .as_ref()
            .map_or(0, |text| text.len() * 4 / 3 + 64);
        match batches.last_mut() {
            Some(batch) if batch.len() < MAX_BATCH_RECORDS && size + bytes <= MAX_BATCH_BYTES => {
                batch.push(record);
                size += bytes;
            }
            _ => {
                batches.push(vec![record]);
                size = bytes;
            }
        }
    }
    batches
}

/// Recebe, mescla e envia até que não restem alterações ou se esgotem as tentativas.
async fn run(database: &Database, remote: &Remote, keys: &Keys) -> Result<Changes, String> {
    let mut changes = Changes::default();
    for _ in 0..ROUNDS {
        let (_, mut cursor) = database.sync_key()?.ok_or(UNAVAILABLE)?;
        loop {
            let page = remote.changes(keys, cursor).await?;
            let applied = database.apply_remote(keys, &page.records, page.cursor)?;
            changes.dates.extend(applied.dates);
            changes.reports |= applied.reports;
            cursor = page.cursor;
            if !page.more {
                break;
            }
        }
        let outgoing = database.outgoing()?;
        if outgoing.is_empty() {
            database.finish_sync()?;
            changes.dates.sort();
            changes.dates.dedup();
            return Ok(changes);
        }
        // Each push is confirmed by the next round, which also catches edits made meanwhile.
        for batch in batches(&outgoing) {
            let Push::Done(result) = remote.push(keys, &batch).await? else {
                break;
            };
            let sent: Vec<(&Outgoing, i64)> = result
                .accepted
                .iter()
                .filter_map(|accepted| {
                    batch
                        .iter()
                        .find(|record| record.kind == accepted.kind && record.id == accepted.id)
                        .map(|record| (*record, accepted.rev))
                })
                .collect();
            database.mark_sent(&sent)?;
            if !result.conflicts.is_empty() {
                break;
            }
        }
    }
    Err("Outro dispositivo está sincronizando ao mesmo tempo. Tente de novo em instantes.".into())
}

// ---------------------------------------------------------------- comandos

pub struct Sync {
    remote: Option<Remote>,
    running: Mutex<()>,
}

impl Sync {
    pub fn new() -> Self {
        Self {
            remote: SERVICE_URL.map(Remote::new),
            running: Mutex::new(()),
        }
    }

    fn remote(&self) -> Result<&Remote, String> {
        self.remote.as_ref().ok_or_else(|| UNAVAILABLE.into())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    available: bool,
    key: Option<String>,
    synced_at: Option<i64>,
    pending: i64,
}

#[derive(Serialize)]
pub struct Outcome {
    status: Status,
    changes: Changes,
}

async fn synchronize(database: &Database, sync: &Sync) -> Result<Outcome, String> {
    let remote = sync.remote()?;
    let (key, _) = database
        .sync_key()?
        .ok_or("Ative a sincronização em Configurações.")?;
    let changes = run(database, remote, &Keys::derive(&key)?).await?;
    Ok(Outcome {
        status: database.status()?,
        changes,
    })
}

#[tauri::command]
pub fn get_sync_status(database: State<'_, Database>) -> Result<Status, String> {
    database.status()
}

#[tauri::command]
pub async fn enable_sync(
    database: State<'_, Database>,
    sync: State<'_, Sync>,
) -> Result<Outcome, String> {
    let _running = sync.running.lock().await;
    let key = format_key(&random());
    sync.remote()?.create(&Keys::derive(&key)?).await?;
    database.start_account(&key).map_err(|_| STORAGE)?;
    synchronize(&database, &sync).await
}

#[tauri::command]
pub async fn join_sync(
    database: State<'_, Database>,
    sync: State<'_, Sync>,
    key: String,
) -> Result<Outcome, String> {
    let _running = sync.running.lock().await;
    let keys = Keys::derive(&key)?;
    sync.remote()?.check(&keys).await?;
    database
        .start_account(&format_key(&parse_key(&key)?))
        .map_err(|_| STORAGE)?;
    synchronize(&database, &sync).await
}

#[tauri::command]
pub async fn sync_now(
    database: State<'_, Database>,
    sync: State<'_, Sync>,
) -> Result<Outcome, String> {
    let _running = sync.running.lock().await;
    synchronize(&database, &sync).await
}

/// Moves the diary to a vault under a new key and deletes the old vault, so computers that
/// still have the old key (a lost one, or a leaked key) stop syncing.
async fn rotate(database: &Database, remote: &Remote) -> Result<Changes, String> {
    let (old_key, _) = database
        .sync_key()?
        .ok_or("Este dispositivo não está sincronizado.")?;
    let old = Keys::derive(&old_key)?;
    // Everything in the old vault reaches this computer before the vault is deleted.
    let mut changes = run(database, remote, &old).await?;
    let key = format_key(&random());
    let keys = Keys::derive(&key)?;
    remote.create(&keys).await?;
    notes::migrate(remote, &old_key, Some(&key)).await?;
    remote.delete(&old).await?;
    database.start_account(&key).map_err(|_| STORAGE)?;
    // If this upload fails, the records stay marked and Sincronizar agora resumes it.
    let sent = run(database, remote, &keys).await?;
    changes.dates.extend(sent.dates);
    changes.reports |= sent.reports;
    Ok(changes)
}

#[tauri::command]
pub async fn rotate_sync_key(
    database: State<'_, Database>,
    sync: State<'_, Sync>,
) -> Result<Outcome, String> {
    let _running = sync.running.lock().await;
    let changes = rotate(&database, sync.remote()?).await?;
    Ok(Outcome {
        status: database.status()?,
        changes,
    })
}

#[tauri::command]
pub async fn disconnect_sync(
    database: State<'_, Database>,
    sync: State<'_, Sync>,
) -> Result<Status, String> {
    let _running = sync.running.lock().await;
    database.clear_account().map_err(|_| STORAGE)?;
    database.status()
}

#[tauri::command]
pub async fn delete_cloud_data(
    database: State<'_, Database>,
    sync: State<'_, Sync>,
) -> Result<Status, String> {
    let _running = sync.running.lock().await;
    let (key, _) = database
        .sync_key()?
        .ok_or("Este dispositivo não está sincronizado.")?;
    notes::migrate(sync.remote()?, &key, None).await?;
    sync.remote()?.delete(&Keys::derive(&key)?).await?;
    database.clear_account().map_err(|_| STORAGE)?;
    database.status()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    fn task(id: char, title: &str) -> Value {
        json!({"id": id.to_string().repeat(32), "title": title, "category": "", "status": "open"})
    }

    #[test]
    fn derives_the_same_vault_from_a_typed_key() {
        let key = format_key(&[7; KEY_BYTES]);
        assert!(key.starts_with("RSTR-") && key.len() == 5 + 32 + 7);
        let typed = key.to_lowercase().replace('-', " ");
        let (first, second) = (Keys::derive(&key).unwrap(), Keys::derive(&typed).unwrap());
        assert_eq!((first.vault_id.len(), first.auth_token.len()), (32, 64));
        assert_eq!(first.vault_id, second.vault_id);
        assert_eq!(first.auth_token, second.auth_token);
        assert_ne!(
            first.vault_id,
            Keys::derive(&format_key(&[8; KEY_BYTES])).unwrap().vault_id
        );
        assert!(Keys::derive("RSTR-ABCD").is_err());
        assert!(Keys::derive("chave").is_err());
    }

    #[test]
    fn encrypted_records_open_only_in_their_own_place() {
        let keys = Keys::derive(&format_key(&random())).unwrap();
        let (nonce, payload) = keys.encrypt("day", "2026-12-11", r#"{"notes":"Reunião"}"#);
        assert!(!payload.contains("Reuni"));
        assert_eq!(
            keys.decrypt("day", "2026-12-11", &nonce, &payload).unwrap()["notes"],
            "Reunião"
        );
        assert!(keys.decrypt("day", "2026-12-12", &nonce, &payload).is_err());
        let other = Keys::derive(&format_key(&random())).unwrap();
        assert!(other
            .decrypt("day", "2026-12-11", &nonce, &payload)
            .is_err());
    }

    /// Registro cifrado pela versão web (src/web/sync-core.ts) com a chave de vinte bytes 7.
    #[test]
    fn opens_records_sealed_by_the_web_version() {
        let key = format_key(&[7; KEY_BYTES]);
        assert_eq!(key, "RSTR-A4DQ-OBYH-A4DQ-OBYH-A4DQ-OBYH-A4DQ-OBYH");
        let keys = Keys::derive(&key).unwrap();
        assert_eq!(keys.vault_id, "bea48bb785323a1d2c815e60f6a2088e");
        assert_eq!(
            keys.auth_token,
            "be55553afe0bd3136db79d6d4c1cbd7e6b86e5b0f339ed766f616864665ebc2c"
        );
        let opened = keys
            .decrypt(
                "day",
                "2026-12-11",
                "InO6JRzupmqr0FcuWkkFGV1iVsS40D9H",
                "5vXR37hyWOMG+Eqq2zfAXo4b/vnBdHC3mUV+ox2/FK9e0RIF",
            )
            .unwrap();
        assert_eq!(opened, json!({"notes": "Reunião"}));
    }

    #[test]
    fn merges_days_changed_on_two_devices() {
        let base = json!({"notes": "Início", "attachments": [], "tasks": [task('a', "A"), task('b', "B"), task('c', "C")]});
        let mut local = base.clone();
        local["notes"] = json!("Início\nLocal");
        local["tasks"] = json!([
            task('a', "A local"),
            task('c', "C"),
            task('d', "Nova local")
        ]);
        let mut remote = base.clone();
        remote["notes"] = json!("Início\nRemoto");
        remote["tasks"] = json!([
            task('a', "A remota"),
            task('b', "B remota"),
            task('e', "Nova remota")
        ]);
        remote["closing"] = json!([]);

        let merged = merge_day(Some(&base), &local, &remote);
        assert_eq!(
            merged["notes"],
            format!("Início\nRemoto{NOTES_SEPARATOR}Início\nLocal")
        );
        let titles: Vec<&str> = merged["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .map(|task| task["title"].as_str().unwrap())
            .collect();
        // A: editada nos dois lados → remota. B: excluída aqui, editada lá → mantida.
        // C: intocada aqui, excluída lá → removida. D e E: novas dos dois lados.
        assert_eq!(
            titles,
            ["A remota", "B remota", "Nova remota", "Nova local"]
        );
        assert_eq!(merged["closing"], json!([]));

        let only_local = merge_day(Some(&base), &local, &base);
        assert_eq!(
            only_local,
            json!({"notes": local["notes"], "attachments": [], "tasks": local["tasks"]})
        );

        let fresh = json!({"notes": "", "attachments": [], "tasks": [task('f', "F")]});
        let joined = merge_day(None, &fresh, &remote);
        assert_eq!(joined["notes"], remote["notes"]);
        assert_eq!(joined["tasks"].as_array().unwrap().len(), 4);
    }

    #[test]
    fn marks_records_for_sending_only_after_sync_is_enabled() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        let day = |notes: &str| {
            serde_json::from_value::<Diary>(json!({"2026-12-11": {"notes": notes, "tasks": []}}))
                .unwrap()
        };
        database.write(day("Antes"), false).unwrap();
        assert_eq!(database.status().unwrap().pending, 0);

        database
            .start_account(&format_key(&[1; KEY_BYTES]))
            .unwrap();
        let outgoing = database.outgoing().unwrap();
        assert_eq!(outgoing.len(), 1);
        assert_eq!(outgoing[0].base_rev, 0);
        database.mark_sent(&[(&outgoing[0], 3)]).unwrap();
        assert_eq!(database.status().unwrap().pending, 0);

        database.write(day("Depois"), false).unwrap();
        let outgoing = database.outgoing().unwrap();
        assert_eq!((outgoing.len(), outgoing[0].base_rev), (1, 3));

        // A version that arrives while this device has edits is merged and stays marked.
        let keys = Keys::derive(&format_key(&[1; KEY_BYTES])).unwrap();
        let (nonce, payload) = keys.encrypt(
            "day",
            "2026-12-11",
            r#"{"notes":"Remoto","attachments":[],"tasks":[]}"#,
        );
        let record = RemoteRecord {
            kind: "day".into(),
            id: "2026-12-11".into(),
            rev: 4,
            deleted: false,
            nonce: Some(nonce),
            payload: Some(payload),
        };
        let changes = database.apply_remote(&keys, &[record], 4).unwrap();
        assert_eq!(changes.dates, ["2026-12-11"]);
        assert_eq!(
            database.read().unwrap()["2026-12-11"]["notes"],
            format!("Remoto{NOTES_SEPARATOR}Depois")
        );
        assert_eq!(database.outgoing().unwrap()[0].base_rev, 4);
        assert_eq!(database.sync_key().unwrap().unwrap().1, 4);

        database.clear_account().unwrap();
        assert_eq!(database.status().unwrap().key, None);
    }

    /// Roda contra o serviço local: `RASTRO_SYNC_TEST_URL=http://localhost:7071/api cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn two_devices_converge_through_the_service() {
        let url = std::env::var("RASTRO_SYNC_TEST_URL").expect("RASTRO_SYNC_TEST_URL");
        let remote = Remote::new(&url);
        let key = format_key(&random());
        let keys = Keys::derive(&key).unwrap();
        let (first, second) = (
            Database::open(Path::new(":memory:")).unwrap(),
            Database::open(Path::new(":memory:")).unwrap(),
        );
        let day = |notes: &str, task_id: char| {
            serde_json::from_value::<Diary>(
                json!({"2026-12-11": {"notes": notes, "tasks": [task(task_id, "T")]}}),
            )
            .unwrap()
        };
        tauri::async_runtime::block_on(async {
            remote.create(&keys).await.unwrap();
            first.write(day("Primeiro", 'a'), false).unwrap();
            first.start_account(&key).unwrap();
            run(&first, &remote, &keys).await.unwrap();

            second.write(day("Segundo", 'b'), false).unwrap();
            second.start_account(&key).unwrap();
            run(&second, &remote, &keys).await.unwrap();
            run(&first, &remote, &keys).await.unwrap();

            let (one, two) = (first.read().unwrap(), second.read().unwrap());
            assert_eq!(one, two);
            assert_eq!(one["2026-12-11"]["tasks"].as_array().unwrap().len(), 2);

            // Rotating on the first computer cuts the second one off.
            rotate(&first, &remote).await.unwrap();
            assert_eq!(
                run(&second, &remote, &keys).await.err().as_deref(),
                Some(REJECTED)
            );
            let (new_key, _) = first.sync_key().unwrap().unwrap();
            assert_ne!(new_key, key);
            let new_keys = Keys::derive(&new_key).unwrap();
            let fresh = Database::open(Path::new(":memory:")).unwrap();
            fresh.start_account(&new_key).unwrap();
            run(&fresh, &remote, &new_keys).await.unwrap();
            assert_eq!(fresh.read().unwrap(), first.read().unwrap());
            remote.delete(&new_keys).await.unwrap();
        });
    }
}
