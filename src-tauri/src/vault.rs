//! Notes kept as `.md` files in a folder the user picks. The files are the source of truth.

use std::{
    ffi::OsStr,
    fs::{self, OpenOptions},
    io::{ErrorKind, Write},
    path::{Component, Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use data_encoding::BASE64;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use tauri::{State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use crate::diary::Database;

/// Deleted items go here, inside the folder, as Obsidian does.
const TRASH: &str = ".trash";

/// Image formats shown inside notes. They stay on this device: Notes sync carries only `.md`.
const IMAGES: [&str; 8] = ["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "svg"];
const MAX_IMAGE: usize = 10 * 1024 * 1024;

#[derive(Serialize, Debug, PartialEq)]
pub struct Note {
    path: String,
    text: String,
    /// Milliseconds since the epoch.
    created: u64,
}

#[derive(Serialize, Debug)]
pub struct Vault {
    location: String,
    notes: Vec<Note>,
    folders: Vec<String>,
    images: Vec<String>,
    /// Files that are not valid UTF-8 or could not be read. They are left untouched.
    skipped: Vec<String>,
}

#[derive(Deserialize, Debug)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Operation {
    /// `previous` is the text last read or written. `None` creates the file and never overwrites one.
    Write {
        path: String,
        text: String,
        previous: Option<String>,
    },
    Move {
        from: String,
        to: String,
    },
    Folder {
        path: String,
    },
    Remove {
        path: String,
        previous: String,
    },
    Rmdir {
        path: String,
    },
    Trash {
        path: String,
    },
    /// Adds an image, in Base64, and never overwrites a file.
    Image {
        path: String,
        data: String,
    },
    /// Puts an item back using the token returned when it was deleted.
    Restore {
        path: String,
        token: String,
    },
}

#[derive(Serialize, Debug, PartialEq)]
pub struct VaultError {
    /// The file changed outside Rastro since it was last read.
    conflict: bool,
    message: String,
}

fn fail(message: impl Into<String>) -> VaultError {
    VaultError {
        conflict: false,
        message: message.into(),
    }
}

fn conflict(path: &str) -> VaultError {
    VaultError {
        conflict: true,
        message: format!("“{path}” foi alterada fora do Rastro."),
    }
}

impl From<&str> for VaultError {
    fn from(message: &str) -> Self {
        fail(message)
    }
}

/// Resolves a path sent by the interface. It must stay inside the folder, without hidden items or links.
fn locate(root: &Path, relative: &str) -> Result<PathBuf, VaultError> {
    let invalid = || fail(format!("Caminho inválido: “{relative}”."));
    let mut path = root.to_path_buf();
    let mut parts = 0;
    for component in Path::new(relative).components() {
        let Component::Normal(name) = component else {
            return Err(invalid());
        };
        if is_hidden(name) {
            return Err(invalid());
        }
        path.push(name);
        parts += 1;
        if fs::symlink_metadata(&path).is_ok_and(|metadata| metadata.is_symlink()) {
            return Err(invalid());
        }
    }
    if parts == 0 {
        return Err(invalid());
    }
    Ok(path)
}

fn is_hidden(name: &OsStr) -> bool {
    name.to_string_lossy().starts_with('.')
}

fn is_markdown(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("md"))
}

fn locate_note(root: &Path, relative: &str) -> Result<PathBuf, VaultError> {
    let path = locate(root, relative)?;
    if is_markdown(&path) {
        Ok(path)
    } else {
        Err(fail(format!("“{relative}” não é um arquivo .md.")))
    }
}

fn is_image(path: &Path) -> bool {
    path.extension().is_some_and(|extension| {
        IMAGES
            .iter()
            .any(|known| extension.eq_ignore_ascii_case(known))
    })
}

fn locate_image(root: &Path, relative: &str) -> Result<PathBuf, VaultError> {
    let path = locate(root, relative)?;
    if is_image(&path) {
        Ok(path)
    } else {
        Err(fail(format!("“{relative}” não é uma imagem.")))
    }
}

fn add_image(root: &Path, path: &str, data: &str) -> Result<(), VaultError> {
    let target = locate_image(root, path)?;
    let bytes = BASE64
        .decode(data.as_bytes())
        .map_err(|_| fail("A imagem não pôde ser lida."))?;
    if bytes.len() > MAX_IMAGE {
        return Err(fail("A imagem passa de 10 MB."));
    }
    create_parent(&target)?;
    let mut file = match OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)
    {
        Ok(file) => file,
        Err(error) if error.kind() == ErrorKind::AlreadyExists => {
            return Err(fail(format!("Já existe um item em “{path}”.")))
        }
        Err(_) => return Err(fail(format!("Não foi possível salvar “{path}”."))),
    };
    file.write_all(&bytes).map_err(|_| {
        let _ = fs::remove_file(&target);
        fail(format!("Não foi possível salvar “{path}”."))
    })
}

fn create_parent(path: &Path) -> Result<(), VaultError> {
    path.parent()
        .map_or(Ok(()), fs::create_dir_all)
        .map_err(|_| fail("Não foi possível criar a pasta. Verifique as permissões."))
}

/// Renames without overwriting. A change of case alone is allowed on case-insensitive disks.
fn rename(from: &Path, to: &Path, label: &str) -> Result<(), VaultError> {
    if fs::symlink_metadata(to).is_ok() {
        let same = matches!((from.canonicalize(), to.canonicalize()), (Ok(a), Ok(b)) if a == b);
        if !same {
            return Err(fail(format!("Já existe um item em “{label}”.")));
        }
    }
    create_parent(to)?;
    fs::rename(from, to).map_err(|error| match error.kind() {
        ErrorKind::NotFound => fail("O item não está mais na pasta."),
        _ => fail(format!("Não foi possível mover para “{label}”.")),
    })
}

fn now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_millis())
}

fn write(root: &Path, path: &str, text: &str, previous: Option<&str>) -> Result<(), VaultError> {
    let target = locate_note(root, path)?;
    let failure = |_| fail(format!("Não foi possível salvar “{path}”."));
    let Some(previous) = previous else {
        create_parent(&target)?;
        let mut file = match OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
        {
            Ok(file) => file,
            Err(error) if error.kind() == ErrorKind::AlreadyExists => return Err(conflict(path)),
            Err(error) => return Err(failure(error)),
        };
        return file.write_all(text.as_bytes()).map_err(failure);
    };
    match fs::read(&target) {
        Ok(current) if current == previous.as_bytes() => {}
        Ok(_) => return Err(conflict(path)),
        Err(error) if error.kind() == ErrorKind::NotFound => return Err(conflict(path)),
        Err(error) => return Err(failure(error)),
    }
    // Writes beside the note and swaps, so an interruption never leaves half a file.
    let draft = target.with_file_name(format!(".rastro-{}.tmp", now_millis()));
    let result = fs::write(&draft, text)
        .and_then(|()| keep_attributes(&target, &draft))
        .and_then(|()| fs::rename(&draft, &target));
    if result.is_err() {
        let _ = fs::remove_file(&draft);
    }
    result.map_err(failure)
}

/// The swap creates a new file, so permissions and creation date are copied from the old one.
fn keep_attributes(from: &Path, to: &Path) -> std::io::Result<()> {
    let metadata = fs::metadata(from)?;
    #[cfg(any(target_os = "macos", windows))]
    {
        #[cfg(target_os = "macos")]
        use std::os::macos::fs::FileTimesExt;
        #[cfg(windows)]
        use std::os::windows::fs::FileTimesExt;

        OpenOptions::new()
            .write(true)
            .open(to)?
            .set_times(fs::FileTimes::new().set_created(metadata.created()?))?;
    }
    fs::set_permissions(to, metadata.permissions())
}

fn trashed(root: &Path, token: &str, path: &str) -> Result<PathBuf, VaultError> {
    if token.is_empty() || !token.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(fail("Item da lixeira inválido."));
    }
    let base = root.join(TRASH);
    if fs::symlink_metadata(&base).is_ok_and(|metadata| metadata.is_symlink()) {
        return Err(fail(
            "A lixeira desta pasta é um atalho e não pode ser usada.",
        ));
    }
    locate(&base.join(token), path)
}

/// Runs one change. Deleting returns the token used to restore the item.
fn apply(root: &Path, operation: Operation) -> Result<Option<String>, VaultError> {
    match operation {
        Operation::Write {
            path,
            text,
            previous,
        } => write(root, &path, &text, previous.as_deref())?,
        Operation::Move { from, to } => {
            rename(&locate(root, &from)?, &locate(root, &to)?, &to)?;
        }
        Operation::Image { path, data } => add_image(root, &path, &data)?,
        Operation::Folder { path } => fs::create_dir_all(locate(root, &path)?)
            .map_err(|_| fail(format!("Não foi possível criar a pasta “{path}”.")))?,
        Operation::Remove { path, previous } => {
            let source = locate_note(root, &path)?;
            if fs::read(source).ok().as_deref() != Some(previous.as_bytes()) {
                return Err(conflict(&path));
            }
            return apply(root, Operation::Trash { path });
        }
        Operation::Rmdir { path } => {
            if let Err(error) = fs::remove_dir(locate(root, &path)?) {
                if !matches!(
                    error.kind(),
                    ErrorKind::DirectoryNotEmpty | ErrorKind::NotFound
                ) {
                    return Err(fail("Não foi possível remover a pasta vazia."));
                }
            }
        }
        Operation::Trash { path } => {
            let source = locate(root, &path)?;
            let mut token = now_millis();
            while root.join(TRASH).join(token.to_string()).exists() {
                token += 1;
            }
            let token = token.to_string();
            rename(&source, &trashed(root, &token, &path)?, &path)?;
            return Ok(Some(token));
        }
        Operation::Restore { path, token } => {
            let source = trashed(root, &token, &path)?;
            rename(&source, &locate(root, &path)?, &path)?;
            // Removes the folders left empty in the trash and stops at the first one in use.
            for folder in source.ancestors().skip(1) {
                if folder == root.join(TRASH) || fs::remove_dir(folder).is_err() {
                    break;
                }
            }
        }
    }
    Ok(None)
}

fn read(root: &Path) -> Result<Vault, VaultError> {
    let mut vault = Vault {
        location: root.to_string_lossy().into_owned(),
        notes: vec![],
        folders: vec![],
        images: vec![],
        skipped: vec![],
    };
    let unavailable = |_| {
        fail("A pasta de notas não está disponível. Verifique se ela foi movida ou escolha outra.")
    };
    let mut pending = vec![(root.to_path_buf(), String::new())];
    while let Some((directory, prefix)) = pending.pop() {
        let entries = match fs::read_dir(&directory) {
            Ok(entries) => entries,
            Err(error) if prefix.is_empty() => return Err(unavailable(error)),
            Err(_) => {
                vault.skipped.push(prefix);
                continue;
            }
        };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let name = entry.file_name();
            if is_hidden(&name) || kind.is_symlink() {
                continue;
            }
            let Some(name) = name.to_str() else {
                vault.skipped.push(name.to_string_lossy().into_owned());
                continue;
            };
            let path = if prefix.is_empty() {
                name.to_owned()
            } else {
                format!("{prefix}/{name}")
            };
            if kind.is_dir() {
                vault.folders.push(path.clone());
                pending.push((entry.path(), path));
            } else if is_markdown(&entry.path()) {
                match fs::read_to_string(entry.path()) {
                    Ok(text) => vault.notes.push(Note {
                        path,
                        text,
                        created: created(&entry.path()),
                    }),
                    Err(_) => vault.skipped.push(path),
                }
            } else if is_image(&entry.path()) {
                vault.images.push(path);
            }
        }
    }
    vault.notes.sort_by(|a, b| a.path.cmp(&b.path));
    vault.folders.sort();
    vault.images.sort();
    vault.skipped.sort();
    Ok(vault)
}

/// Creation date, or the last change on disks that do not record it. Copying a file can renew the
/// creation date, so the older of the two wins.
fn created(path: &Path) -> u64 {
    let Ok(metadata) = fs::metadata(path) else {
        return 0;
    };
    [metadata.created(), metadata.modified()]
        .into_iter()
        .flatten()
        .filter_map(|time| time.duration_since(UNIX_EPOCH).ok())
        .map(|elapsed| elapsed.as_millis() as u64)
        .min()
        .unwrap_or(0)
}

impl Database {
    fn vault_path(&self) -> Result<Option<PathBuf>, VaultError> {
        let path: Option<String> = self
            .connection()?
            .query_row("SELECT path FROM vault WHERE id = 1", [], |row| row.get(0))
            .optional()
            .map_err(|_| fail("Não foi possível ler a pasta de notas no SQLite."))?;
        Ok(path.map(PathBuf::from))
    }

    fn save_vault_path(&self, path: &Path) -> Result<(), VaultError> {
        let path = path
            .to_str()
            .ok_or_else(|| fail("O nome desta pasta não é compatível. Escolha outra."))?;
        self.connection()?
            .execute(
                "INSERT INTO vault (id, path) VALUES (1, ?1)
                 ON CONFLICT(id) DO UPDATE SET path = excluded.path",
                params![path],
            )
            .map_err(|_| fail("Não foi possível salvar a pasta de notas no SQLite."))?;
        Ok(())
    }
}

/// `None` while no folder has been chosen.
#[tauri::command]
pub async fn load_vault(database: State<'_, Database>) -> Result<Option<Vault>, VaultError> {
    database.vault_path()?.map(|root| read(&root)).transpose()
}

/// Opens the system picker. The interface never sends a folder path. `None` when cancelled.
#[tauri::command]
pub async fn choose_vault(
    window: WebviewWindow,
    database: State<'_, Database>,
) -> Result<Option<Vault>, VaultError> {
    // Without a parent, macOS may attach the picker to the hidden quick capture window.
    let Some(folder) = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Escolha a pasta das notas")
        .blocking_pick_folder()
    else {
        return Ok(None);
    };
    let path = folder
        .into_path()
        .map_err(|_| fail("Não foi possível abrir esta pasta."))?;
    let vault = read(&path)?;
    database.save_vault_path(&path)?;
    Ok(Some(vault))
}

/// `location` is the folder shown in the interface, so a change never lands in another one.
#[tauri::command]
pub async fn change_vault(
    database: State<'_, Database>,
    location: String,
    operation: Operation,
) -> Result<Option<String>, VaultError> {
    apply(&folder(&database, &location)?, operation)
}

/// Raw bytes, so a large image does not travel as JSON.
#[tauri::command]
pub async fn read_vault_image(
    database: State<'_, Database>,
    location: String,
    path: String,
) -> Result<tauri::ipc::Response, VaultError> {
    let target = locate_image(&folder(&database, &location)?, &path)?;
    let bytes = fs::read(target).map_err(|_| fail(format!("A imagem “{path}” não está na pasta.")))?;
    Ok(tauri::ipc::Response::new(bytes))
}

fn folder(database: &Database, location: &str) -> Result<PathBuf, VaultError> {
    let root = database
        .vault_path()?
        .filter(|root| root.to_string_lossy() == location)
        .ok_or_else(|| fail("A pasta de notas mudou. Reinicie o Rastro."))?;
    if !root.is_dir() {
        return Err(fail(
            "A pasta de notas não está disponível. Verifique se ela foi movida ou escolha outra.",
        ));
    }
    Ok(root)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn run(root: &Path, operation: serde_json::Value) -> Result<Option<String>, VaultError> {
        apply(root, serde_json::from_value(operation).unwrap())
    }

    #[test]
    fn adds_images_without_overwriting_and_lists_them() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let image = json!({"kind": "image", "path": "Projetos/foto.png", "data": "iVBORw0KGgo="});
        run(root, image.clone()).unwrap();
        assert_eq!(fs::read(root.join("Projetos/foto.png")).unwrap(), b"\x89PNG\r\n\x1a\n");
        assert!(run(root, image).is_err());
        assert!(run(root, json!({"kind": "image", "path": "nota.md", "data": ""})).is_err());
        assert!(run(root, json!({"kind": "image", "path": "../fora.png", "data": ""})).is_err());
        let vault = read(root).unwrap();
        assert_eq!(vault.images, ["Projetos/foto.png"]);
        assert!(vault.notes.is_empty());
    }

    #[test]
    fn reads_notes_and_leaves_hidden_and_unreadable_files_alone() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        fs::create_dir_all(root.join("Projetos/Vazia")).unwrap();
        fs::create_dir_all(root.join(".obsidian")).unwrap();
        fs::write(root.join("Projetos/Migração.md"), "Olá").unwrap();
        fs::write(root.join(".obsidian/oculta.md"), "x").unwrap();
        fs::write(root.join("imagem.png"), "x").unwrap();
        fs::write(root.join("antiga.md"), [0xff, 0xfe]).unwrap();
        let vault = read(root).unwrap();
        assert_eq!(vault.notes.len(), 1);
        assert_eq!(vault.notes[0].path, "Projetos/Migração.md");
        assert!(vault.notes[0].created > 0);
        assert_eq!(vault.folders, ["Projetos", "Projetos/Vazia"]);
        assert_eq!(vault.skipped, ["antiga.md"]);
    }

    #[test]
    fn never_overwrites_changes_made_outside() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        run(
            root,
            json!({"kind": "write", "path": "a/nota.md", "text": "um", "previous": null}),
        )
        .unwrap();
        run(
            root,
            json!({"kind": "write", "path": "a/nota.md", "text": "dois", "previous": "um"}),
        )
        .unwrap();
        fs::write(root.join("a/nota.md"), "de fora").unwrap();
        for previous in [json!("dois"), json!(null)] {
            let error = run(
                root,
                json!({"kind": "write", "path": "a/nota.md", "text": "três", "previous": previous}),
            )
            .unwrap_err();
            assert!(error.conflict);
        }
        assert_eq!(
            fs::read_to_string(root.join("a/nota.md")).unwrap(),
            "de fora"
        );
        assert_eq!(fs::read_dir(root.join("a")).unwrap().count(), 1);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn keeps_the_creation_date_after_an_edit() {
        let folder = tempfile::tempdir().unwrap();
        let path = folder.path().join("nota.md");
        fs::write(&path, "um").unwrap();
        let before = fs::metadata(&path).unwrap().created().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        write(folder.path(), "nota.md", "dois", Some("um")).unwrap();
        assert_eq!(fs::metadata(&path).unwrap().created().unwrap(), before);
    }

    #[test]
    fn moves_deletes_and_restores_folders_with_other_files() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        fs::create_dir_all(root.join("A")).unwrap();
        fs::write(root.join("A/nota.md"), "texto").unwrap();
        fs::write(root.join("A/foto.png"), "imagem").unwrap();
        fs::write(root.join("ocupado.md"), "outro").unwrap();
        run(root, json!({"kind": "move", "from": "A", "to": "B/A"})).unwrap();
        assert!(root.join("B/A/foto.png").exists());
        assert!(run(
            root,
            json!({"kind": "move", "from": "B/A/nota.md", "to": "ocupado.md"})
        )
        .is_err());
        let token = run(root, json!({"kind": "trash", "path": "B/A"}))
            .unwrap()
            .unwrap();
        assert!(!root.join("B/A").exists());
        run(
            root,
            json!({"kind": "restore", "path": "B/A", "token": token}),
        )
        .unwrap();
        assert!(root.join("B/A/foto.png").exists());
        assert_eq!(fs::read_dir(root.join(TRASH)).unwrap().count(), 0);
    }

    #[test]
    fn changes_only_the_case_of_a_name() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        fs::write(root.join("nota.md"), "texto").unwrap();
        run(
            root,
            json!({"kind": "move", "from": "nota.md", "to": "Nota.md"}),
        )
        .unwrap();
        assert_eq!(read(root).unwrap().notes[0].path, "Nota.md");
    }

    #[test]
    fn rejects_paths_outside_the_folder() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path().join("notas");
        fs::create_dir(&root).unwrap();
        fs::write(folder.path().join("fora.md"), "x").unwrap();
        for path in [
            "../fora.md",
            "/tmp/x.md",
            "",
            ".obsidian/a.md",
            "a/../../fora.md",
            "script.sh",
        ] {
            assert!(
                run(
                    &root,
                    json!({"kind": "write", "path": path, "text": "y", "previous": "x"})
                )
                .is_err(),
                "{path}"
            );
        }
        assert!(run(
            &root,
            json!({"kind": "restore", "path": "a.md", "token": "../.."})
        )
        .is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(folder.path(), root.join("atalho")).unwrap();
            assert!(run(
                &root,
                json!({"kind": "write", "path": "atalho/fora.md", "text": "y", "previous": "x"})
            )
            .is_err());
            assert!(read(&root).unwrap().notes.is_empty());
        }
        assert_eq!(
            fs::read_to_string(folder.path().join("fora.md")).unwrap(),
            "x"
        );
    }

    #[test]
    fn remembers_the_chosen_folder() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        assert_eq!(database.vault_path().unwrap(), None);
        database.save_vault_path(Path::new("/a")).unwrap();
        database.save_vault_path(Path::new("/b")).unwrap();
        assert_eq!(database.vault_path().unwrap(), Some(PathBuf::from("/b")));
    }

    #[test]
    fn removes_unchanged_notes_and_empty_folders() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        fs::create_dir_all(root.join("pasta/sub")).unwrap();
        fs::write(root.join("pasta/sub/nota.md"), "original").unwrap();

        let conflict = run(
            root,
            json!({"kind": "remove", "path": "pasta/sub/nota.md", "previous": "outro"}),
        )
        .unwrap_err();
        assert!(conflict.conflict);
        assert!(root.join("pasta/sub/nota.md").exists());

        let token = run(
            root,
            json!({"kind": "remove", "path": "pasta/sub/nota.md", "previous": "original"}),
        )
        .unwrap();
        assert!(token.is_some());
        assert!(!root.join("pasta/sub/nota.md").exists());

        run(root, json!({"kind": "rmdir", "path": "pasta"})).unwrap();
        assert!(root.join("pasta").exists());
        run(root, json!({"kind": "rmdir", "path": "pasta/sub"})).unwrap();
        assert!(!root.join("pasta/sub").exists());
        run(root, json!({"kind": "rmdir", "path": "pasta"})).unwrap();
        assert!(!root.join("pasta").exists());
        run(root, json!({"kind": "rmdir", "path": "inexistente"})).unwrap();
    }
}
