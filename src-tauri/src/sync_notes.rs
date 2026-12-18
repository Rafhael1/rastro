// Um cofre independente aceita o mesmo protocolo sem enviar novos tipos a clientes antigos.
use super::*;

const ID: &str = "00000000000000000000000000000001";
const RETRY: &str = "As notas mudaram em outro dispositivo. Sincronize novamente.";

fn keys(key: &str) -> Result<Keys, String> {
    Keys::with_salt(key, b"rastro-notas-v1")
}

async fn exists(remote: &Remote, keys: &Keys) -> Result<bool, String> {
    match remote.check(keys).await {
        Ok(()) => Ok(true),
        Err(error) if error == REJECTED => Ok(false),
        Err(error) => Err(error),
    }
}

async fn read(remote: &Remote, keys: &Keys) -> Result<(i64, Option<Value>), String> {
    if !exists(remote, keys).await? {
        return Ok((0, None));
    }
    let page = remote.changes(keys, 0).await?;
    match page.records.as_slice() {
        [] => Ok((0, None)),
        [record] if record.id == ID && record.kind == "report" => {
            let nonce = record.nonce.as_deref().ok_or(RETRY)?;
            let payload = record.payload.as_deref().ok_or(RETRY)?;
            Ok((
                record.rev,
                Some(keys.decrypt("report", ID, nonce, payload)?),
            ))
        }
        _ => Err(RETRY.into()),
    }
}

async fn write(remote: &Remote, keys: &Keys, rev: i64, value: Value) -> Result<(), String> {
    let text = value.to_string();
    if text.len() > MAX_RECORD_BYTES {
        return Err("O acervo ultrapassa 16 MiB.".into());
    }
    if rev == 0 && !exists(remote, keys).await? {
        remote.create(keys).await?;
    }
    let outgoing = Outgoing {
        kind: "report".into(),
        id: ID.into(),
        base_rev: rev,
        plaintext: Some(text),
    };
    match remote.push(keys, &[&outgoing]).await? {
        Push::Done(result) if result.accepted.len() == 1 => Ok(()),
        _ => Err(RETRY.into()),
    }
}

pub(super) async fn migrate(remote: &Remote, old: &str, new: Option<&str>) -> Result<(), String> {
    let source = keys(old)?;
    if !exists(remote, &source).await? {
        return Ok(());
    }
    if let Some(key) = new {
        let (rev, value) = read(remote, &source).await?;
        if let Some(value) = value {
            write(remote, &keys(key)?, 0, value).await?;
            if remote.changes(&source, rev).await?.cursor != rev {
                return Err(RETRY.into());
            }
        }
    }
    remote.delete(&source).await
}

#[tauri::command]
pub async fn sync_notes(
    database: State<'_, Database>,
    sync: State<'_, Sync>,
    update: Option<(i64, Value)>,
) -> Result<Value, String> {
    let _running = sync.running.lock().await;
    let remote = sync.remote()?;
    let (key, _) = database.sync_key()?.ok_or(UNAVAILABLE)?;
    let keys = keys(&key)?;
    if let Some((rev, value)) = update {
        write(remote, &keys, rev, value).await?;
        return Ok(Value::Null);
    }
    let (rev, value) = read(remote, &keys).await?;
    Ok(json!({ "rev": rev, "value": value }))
}
