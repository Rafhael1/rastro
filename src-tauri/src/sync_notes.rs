// Cofres independentes aceitam o mesmo protocolo sem enviar novos tipos a clientes antigos.
// Cada cofre guarda um único registro com o acervo inteiro: Notas ou assuntos.
use super::*;

const ID: &str = "00000000000000000000000000000001";

struct Vault {
    salt: &'static [u8],
    retry: &'static str,
    too_large: &'static str,
}

const NOTES: Vault = Vault {
    salt: b"rastro-notas-v1",
    retry: "As notas mudaram em outro dispositivo. Sincronize novamente.",
    too_large: "O acervo ultrapassa 16 MiB.",
};

const SUBJECTS: Vault = Vault {
    salt: b"rastro-assuntos-v1",
    retry: "As linhas do tempo mudaram em outro dispositivo. Sincronize novamente.",
    too_large: "As linhas do tempo ultrapassam 16 MiB.",
};

fn keys(vault: &Vault, key: &str) -> Result<Keys, String> {
    Keys::with_salt(key, vault.salt)
}

async fn exists(remote: &Remote, keys: &Keys) -> Result<bool, String> {
    match remote.check(keys).await {
        Ok(()) => Ok(true),
        Err(error) if error == REJECTED => Ok(false),
        Err(error) => Err(error),
    }
}

async fn read(vault: &Vault, remote: &Remote, keys: &Keys) -> Result<(i64, Option<Value>), String> {
    if !exists(remote, keys).await? {
        return Ok((0, None));
    }
    let page = remote.changes(keys, 0).await?;
    match page.records.as_slice() {
        [] => Ok((0, None)),
        [record] if record.id == ID && record.kind == "report" => {
            let nonce = record.nonce.as_deref().ok_or(vault.retry)?;
            let payload = record.payload.as_deref().ok_or(vault.retry)?;
            Ok((
                record.rev,
                Some(keys.decrypt("report", ID, nonce, payload)?),
            ))
        }
        _ => Err(vault.retry.into()),
    }
}

/// Envia o acervo sobre a revisão `rev` e devolve a revisão aceita.
async fn write(
    vault: &Vault,
    remote: &Remote,
    keys: &Keys,
    rev: i64,
    value: Value,
) -> Result<i64, String> {
    let text = value.to_string();
    if text.len() > MAX_RECORD_BYTES {
        return Err(vault.too_large.into());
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
        Push::Done(result) if result.accepted.len() == 1 => Ok(result.accepted[0].rev),
        _ => Err(vault.retry.into()),
    }
}

/// Copia cada cofre para a chave nova, quando há uma, e apaga o da chave antiga.
pub(super) async fn migrate(remote: &Remote, old: &str, new: Option<&str>) -> Result<(), String> {
    for vault in [&NOTES, &SUBJECTS] {
        let source = keys(vault, old)?;
        if !exists(remote, &source).await? {
            continue;
        }
        if let Some(key) = new {
            let (rev, value) = read(vault, remote, &source).await?;
            if let Some(value) = value {
                write(vault, remote, &keys(vault, key)?, 0, value).await?;
                if remote.changes(&source, rev).await?.cursor != rev {
                    return Err(vault.retry.into());
                }
            }
        }
        remote.delete(&source).await?;
    }
    Ok(())
}

async fn exchange(
    vault: &Vault,
    database: &Database,
    sync: &Sync,
    update: Option<(i64, Value)>,
) -> Result<Value, String> {
    let _running = sync.running.lock().await;
    let remote = sync.remote()?;
    let (key, _) = database.sync_key()?.ok_or(UNAVAILABLE)?;
    let keys = keys(vault, &key)?;
    if let Some((rev, value)) = update {
        return Ok(json!(write(vault, remote, &keys, rev, value).await?));
    }
    let (rev, value) = read(vault, remote, &keys).await?;
    Ok(json!({ "rev": rev, "value": value }))
}

#[tauri::command]
pub async fn sync_notes(
    database: State<'_, Database>,
    sync: State<'_, Sync>,
    update: Option<(i64, Value)>,
) -> Result<Value, String> {
    exchange(&NOTES, &database, &sync, update).await
}

/// Lê o cofre de assuntos ou, com `update`, envia o acervo mesclado e devolve a revisão.
#[tauri::command]
pub async fn sync_subjects(
    database: State<'_, Database>,
    sync: State<'_, Sync>,
    update: Option<(i64, Value)>,
) -> Result<Value, String> {
    exchange(&SUBJECTS, &database, &sync, update).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore]
    fn subjects_vault_rejects_stale_writes_and_moves_with_the_key() {
        let url = std::env::var("RASTRO_SYNC_TEST_URL").expect("RASTRO_SYNC_TEST_URL");
        let remote = Remote::new(&url);
        let (old, new) = (format_key(&random()), format_key(&random()));
        let value = json!({"subjects": [{"id": "a".repeat(32), "name": "Migração do banco"}]});
        tauri::async_runtime::block_on(async {
            let keys = keys(&SUBJECTS, &old).unwrap();
            assert_eq!(read(&SUBJECTS, &remote, &keys).await.unwrap(), (0, None));
            let rev = write(&SUBJECTS, &remote, &keys, 0, value.clone())
                .await
                .unwrap();
            assert_eq!(
                read(&SUBJECTS, &remote, &keys).await.unwrap(),
                (rev, Some(value.clone()))
            );
            assert_eq!(
                write(&SUBJECTS, &remote, &keys, 0, json!({"subjects": []})).await,
                Err(SUBJECTS.retry.to_string())
            );

            migrate(&remote, &old, Some(&new)).await.unwrap();
            assert!(!exists(&remote, &keys).await.unwrap());
            let moved = read(&SUBJECTS, &remote, &super::keys(&SUBJECTS, &new).unwrap())
                .await
                .unwrap();
            assert_eq!(moved.1, Some(value));
            migrate(&remote, &new, None).await.unwrap();
        });
    }
}
