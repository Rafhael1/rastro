use std::{
    collections::BTreeMap,
    path::Path,
    sync::{Mutex, MutexGuard},
};

use chrono::NaiveDate;
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::State;

use crate::reports::{import_reports, Report};
use crate::subjects::{replace_subjects, Subject};

pub type Diary = BTreeMap<NaiveDate, Day>;

#[derive(Deserialize, Serialize)]
pub struct Day {
    notes: String,
    tasks: Vec<Task>,
    #[serde(default)]
    attachments: Vec<Attachment>,
    #[serde(skip_serializing_if = "Option::is_none")]
    closing: Option<Vec<ClosingItem>>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Task {
    id: String,
    title: String,
    category: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    project: Option<String>,
    status: TaskStatus,
    completed_on: Option<NaiveDate>,
    blocked_on: Option<NaiveDate>,
    unblocked_on: Option<NaiveDate>,
    blocker_reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    completion_note: Option<String>,
    review_on: Option<NaiveDate>,
    deferrals: Option<u32>,
    moved_to: Option<NaiveDate>,
    source: Option<Source>,
    question: Option<String>,
    person: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    history: Option<Vec<TaskEvent>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    attachments: Vec<Attachment>,
}

#[derive(Deserialize, Serialize)]
struct TaskEvent {
    on: NaiveDate,
    kind: TaskEventKind,
    #[serde(skip_serializing_if = "Option::is_none")]
    from: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    to: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum TaskEventKind {
    Status,
    Review,
    Moved,
}

#[derive(Deserialize, Serialize)]
struct Attachment {
    name: String,
    #[serde(rename = "type")]
    media_type: String,
    data: String,
}

impl Attachment {
    fn valid(&self) -> bool {
        let data = self.data.as_bytes();
        let unpadded = self.data.trim_end_matches('=').as_bytes();
        !self.name.is_empty()
            && data.len() % 4 == 0
            && data.len() - unpadded.len() <= 2
            && unpadded.len().saturating_mul(3) / 4 <= 2 * 1024 * 1024
            && unpadded
                .iter()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/'))
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum TaskStatus {
    Open,
    Waiting,
    Blocked,
    Done,
    Moved,
}

#[derive(Deserialize, Serialize)]
struct Source {
    date: NaiveDate,
    text: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct ClosingItem {
    kind: String,
    text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    context: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    revisit_on: Option<NaiveDate>,
}

/// Backup file. A file with only the days, `{ "YYYY-MM-DD": day }`, is also accepted.
#[derive(Deserialize)]
struct Backup {
    format: String,
    version: u32,
    days: Diary,
    reports: Vec<Report>,
    subjects: Vec<Subject>,
}

const INVALID_BACKUP: &str = "Este arquivo não é um backup válido do Rastro. Nada foi importado.";
const IMPORT_FAILED: &str = "Não foi possível gravar a importação. Nada foi importado.";
const NOT_EMPTY: &str =
    "A importação precisa de um Rastro vazio: sem dias, resumos salvos ou linhas do tempo.";

fn parse_backup(content: &str) -> Option<Backup> {
    let file: Value = serde_json::from_str(content).ok()?;
    if file.get("format").is_none() {
        return Some(Backup {
            format: String::new(),
            version: 1,
            days: serde_json::from_value(file).ok()?,
            reports: Vec::new(),
            subjects: Vec::new(),
        });
    }
    let backup: Backup = serde_json::from_value(file).ok()?;
    (backup.format == "rastro-backup" && backup.version == 1).then_some(backup)
}

pub struct Database(Mutex<Connection>);

impl Database {
    pub fn open(path: &Path) -> rusqlite::Result<Self> {
        Self::initialize(Connection::open(path)?)
    }

    pub(crate) fn connection(&self) -> Result<MutexGuard<'_, Connection>, &'static str> {
        self.0.lock().map_err(|_| "Conexão SQLite indisponível")
    }

    fn initialize(mut connection: Connection) -> rusqlite::Result<Self> {
        connection.pragma_update(None, "foreign_keys", true)?;
        let migration = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let version =
            migration.pragma_query_value(None, "user_version", |row| row.get::<_, u32>(0))?;
        if version > 9 {
            return Err(rusqlite::Error::InvalidQuery);
        }
        if version == 0 {
            migration.execute_batch(include_str!("../migrations/001_initial.sql"))?;
        }
        if version < 2 {
            migration.execute_batch(include_str!("../migrations/002_closing_confirmation.sql"))?;
            migration.pragma_update(None, "user_version", 2)?;
        }
        if version < 3 {
            migration.execute_batch(include_str!("../migrations/003_attachments.sql"))?;
            migration.pragma_update(None, "user_version", 3)?;
        }
        if version < 4 {
            migration.execute_batch(include_str!("../migrations/004_openai_profile.sql"))?;
            migration.pragma_update(None, "user_version", 4)?;
        }
        if version < 5 {
            migration.execute_batch(include_str!("../migrations/005_reports.sql"))?;
            migration.pragma_update(None, "user_version", 5)?;
        }
        if version < 6 {
            migration.execute_batch(include_str!("../migrations/006_decisions.sql"))?;
            migration.pragma_update(None, "user_version", 6)?;
        }
        if version < 7 {
            migration.execute_batch(include_str!("../migrations/007_sync.sql"))?;
            migration.pragma_update(None, "user_version", 7)?;
        }
        if version < 8 {
            migration.execute_batch(include_str!("../migrations/008_vault.sql"))?;
            migration.pragma_update(None, "user_version", 8)?;
        }
        if version < 9 {
            migration.execute_batch(include_str!("../migrations/009_subjects.sql"))?;
            migration.pragma_update(None, "user_version", 9)?;
        }
        migration.commit()?;
        Ok(Self(Mutex::new(connection)))
    }

    #[cfg(test)]
    pub(crate) fn write(&self, changes: Diary) -> Result<(), Box<dyn std::error::Error>> {
        self.save(changes, BTreeMap::new()).map(|_| ())
    }

    /// Imports a whole backup, or nothing, into a database without records.
    fn import(&self, content: &str) -> Result<(), String> {
        let backup = parse_backup(content).ok_or(INVALID_BACKUP)?;
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| IMPORT_FAILED)?;
        // A day left blank after its content was removed does not count as a record.
        let used: bool = transaction
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM days WHERE closing_confirmed OR attachments <> '[]')
                     OR EXISTS(SELECT 1 FROM tasks) OR EXISTS(SELECT 1 FROM reports)
                     OR EXISTS(SELECT 1 FROM subjects)",
                [],
                |row| row.get(0),
            )
            .map_err(|_| IMPORT_FAILED)?;
        if used || has_notes(&transaction).map_err(|_| IMPORT_FAILED)? {
            return Err(NOT_EMPTY.into());
        }
        let dates: Vec<String> = backup.days.keys().map(ToString::to_string).collect();
        // The tables and these functions also reject repeated ids and invalid attachments.
        write_days(&transaction, backup.days)
            .and_then(|()| Ok(crate::sync::mark_dirty(&transaction, "day", &dates)?))
            .and_then(|()| import_reports(&transaction, backup.reports))
            .and_then(|()| replace_subjects(&transaction, &backup.subjects))
            .map_err(|_| INVALID_BACKUP)?;
        transaction.commit().map_err(|_| IMPORT_FAILED.into())
    }

    /// Saves days from the editor. A day listed in `bases` changed in a sync while the editor
    /// still had edits based on `bases[date]` (`null` when it was never saved): those edits are
    /// merged with the stored day. Returns the merged days so the editor can show them.
    fn save(
        &self,
        mut changes: Diary,
        bases: BTreeMap<NaiveDate, Value>,
    ) -> Result<BTreeMap<String, Value>, Box<dyn std::error::Error>> {
        let mut connection = self.connection()?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let mut merged = BTreeMap::new();
        for (date, base) in bases {
            let key = date.to_string();
            let (Some(local), Some(current)) = (changes.get(&date), read_day(&transaction, &key)?)
            else {
                continue;
            };
            let normalize = |value: Value| -> Result<Value, Box<dyn std::error::Error>> {
                Ok(serde_json::to_value(serde_json::from_value::<Day>(value)?)?)
            };
            let base = (!base.is_null()).then(|| normalize(base)).transpose()?;
            let day: Day = serde_json::from_value(crate::sync::merge_day(
                base.as_ref(),
                &serde_json::to_value(local)?,
                &normalize(current)?,
            ))?;
            merged.insert(key, serde_json::to_value(&day)?);
            changes.insert(date, day);
        }
        let dates: Vec<String> = changes.keys().map(ToString::to_string).collect();
        write_days(&transaction, changes)?;
        crate::sync::mark_dirty(&transaction, "day", &dates)?;
        transaction.commit()?;
        Ok(merged)
    }

    pub(crate) fn read(&self) -> Result<Value, Box<dyn std::error::Error>> {
        let connection = self.connection()?;
        read_days(&connection)
    }
}

/// Replaces whole days inside the caller's transaction, keeping list order.
pub(crate) fn write_days(
    transaction: &Connection,
    changes: Diary,
) -> Result<(), Box<dyn std::error::Error>> {
    for date in changes.keys() {
        let date = date.to_string();
        transaction.execute("DELETE FROM tasks WHERE day = ?1", [&date])?;
        transaction.execute("DELETE FROM closing_items WHERE day = ?1", [&date])?;
    }
    for (date, entry) in changes {
        if !entry
            .attachments
            .iter()
            .chain(entry.tasks.iter().flat_map(|task| &task.attachments))
            .all(Attachment::valid)
        {
            return Err("Anexo inválido.".into());
        }
        let date = date.to_string();
        transaction.execute(
                "INSERT INTO days (date, notes, closing_confirmed, attachments) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(date) DO UPDATE SET notes = excluded.notes,
                     closing_confirmed = excluded.closing_confirmed, attachments = excluded.attachments",
                params![date, entry.notes, entry.closing.is_some(), serde_json::to_string(&entry.attachments)?],
            )?;
        for (position, task) in entry.tasks.iter().enumerate() {
            if task.id.len() != 32 || !task.id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                return Err("Identificador de tarefa inválido.".into());
            }
            let data = serde_json::to_string(task)?;
            transaction.execute(
                "INSERT INTO tasks (id, day, position, data) VALUES (?1, ?2, ?3, ?4)",
                params![task.id, date, i64::try_from(position)?, data],
            )?;
        }
        for (position, item) in entry.closing.into_iter().flatten().enumerate() {
            transaction.execute(
                "INSERT INTO closing_items (day, position, kind, text, context, revisit_on)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    date,
                    i64::try_from(position)?,
                    item.kind,
                    item.text,
                    item.context,
                    item.revisit_on.map(|date| date.to_string())
                ],
            )?;
        }
    }
    Ok(())
}

/// Same rule as `isEmptyDay` in `backup.js`: white space alone is not a note.
fn has_notes(connection: &Connection) -> rusqlite::Result<bool> {
    let mut statement = connection.prepare("SELECT notes FROM days")?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let notes: String = row.get(0)?;
        if !notes
            .trim_matches(|char: char| char.is_whitespace() || char == '\u{feff}')
            .is_empty()
        {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(crate) fn read_days(connection: &Connection) -> Result<Value, Box<dyn std::error::Error>> {
    read_where(connection, None)
}

fn read_day(
    connection: &Connection,
    date: &str,
) -> Result<Option<Value>, Box<dyn std::error::Error>> {
    Ok(read_where(connection, Some(date))?.get(date).cloned())
}

fn read_where(
    connection: &Connection,
    date: Option<&str>,
) -> Result<Value, Box<dyn std::error::Error>> {
    // The ORDER BY clauses inside the aggregates preserve the editor's list order.
    let data: String = connection.query_row(
            "SELECT json_group_object(date, json_patch(json_object(
                'notes', notes,
                'attachments', json(attachments),
                'tasks', json((SELECT json_group_array(json(data) ORDER BY position) FROM tasks WHERE day = days.date))
             ), CASE WHEN closing_confirmed THEN json_object(
                'closing', json((SELECT json_group_array(json_patch(json_object('kind', kind, 'text', text),
                                json_object('context', context, 'revisitOn', revisit_on)) ORDER BY position)
                            FROM closing_items WHERE day = days.date))
             ) ELSE '{}' END)) FROM days WHERE ?1 IS NULL OR date = ?1",
            [date],
            |row| row.get(0),
        )?;
    Ok(serde_json::from_str(&data)?)
}

#[tauri::command]
pub fn load_diary(database: State<'_, Database>) -> Result<Value, String> {
    database
        .read()
        .map_err(|_| "Não foi possível abrir o diário.".into())
}

#[tauri::command]
pub fn save_diary(
    database: State<'_, Database>,
    changes: Diary,
    bases: Option<BTreeMap<NaiveDate, Value>>,
) -> Result<BTreeMap<String, Value>, String> {
    database
        .save(changes, bases.unwrap_or_default())
        .map_err(|_| "Não foi possível salvar o diário.".into())
}

#[tauri::command]
pub fn import_diary(database: State<'_, Database>, content: String) -> Result<(), String> {
    database.import(&content)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn saves_imported_attachments_and_removes_them_with_their_record() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        let attachment = json!({"name": "reuniao.txt", "type": "text/plain", "data": "T2zDoQ=="});
        let date = "2026-12-01";
        let entry = json!({
            "notes": "",
            "attachments": [&attachment],
            "tasks": [{
                "id": "a".repeat(32), "title": "Tarefa", "category": "", "status": "open",
                "attachments": [&attachment]
            }]
        });
        database
            .write(serde_json::from_value(json!({(date): entry})).unwrap())
            .unwrap();
        let loaded = database.read().unwrap();
        assert_eq!(loaded[date]["attachments"], json!([&attachment]));
        assert_eq!(
            loaded[date]["tasks"][0]["attachments"],
            json!([&attachment])
        );

        let invalid = json!({(date): {
            "notes": "", "tasks": [], "attachments": [{"name": "a", "type": "", "data": "==="}]
        }});
        assert!(database
            .write(serde_json::from_value(invalid).unwrap())
            .is_err());
        assert_eq!(database.read().unwrap(), loaded);

        let cleared = json!({(date): {"notes": "", "tasks": []}});
        database
            .write(serde_json::from_value(cleared).unwrap())
            .unwrap();
        assert_eq!(database.read().unwrap()[date]["attachments"], json!([]));
        assert_eq!(database.read().unwrap()[date]["tasks"], json!([]));
    }

    #[test]
    fn distinguishes_open_days_from_confirmed_closings_after_migration() {
        let connection = Connection::open_in_memory().unwrap();
        connection
            .execute_batch(include_str!("../migrations/001_initial.sql"))
            .unwrap();
        connection
            .execute_batch(
                "PRAGMA user_version = 1;
                 INSERT INTO days VALUES ('2026-12-01', 'Anotação'), ('2026-12-02', 'Reunião');
                 INSERT INTO closing_items VALUES ('2026-12-02', 0, 'decision', 'Decidido');",
            )
            .unwrap();
        let database = Database::initialize(connection).unwrap();
        let migrated = database.read().unwrap();
        assert!(migrated["2026-12-01"].get("closing").is_none());
        assert_eq!(migrated["2026-12-02"]["closing"][0]["text"], "Decidido");

        let closing = json!({"2026-12-01": {"notes": "Anotação", "tasks": [], "closing": []}});
        database
            .write(serde_json::from_value(closing).unwrap())
            .unwrap();
        let saved = database.read().unwrap();
        assert_eq!(saved["2026-12-01"]["closing"], json!([]));
        assert_eq!(saved["2026-12-01"]["notes"], "Anotação");
        assert_eq!(saved["2026-12-02"], migrated["2026-12-02"]);
    }

    #[test]
    fn keeps_waiting_status_and_task_history() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        let task = json!({
            "id": "f".repeat(32), "title": "Lista de participantes", "category": "", "status": "waiting",
            "person": "Ana", "reviewOn": "2026-12-14",
            "history": [
                {"on": "2026-12-11", "kind": "status", "from": "open", "to": "waiting"},
                {"on": "2026-12-11", "kind": "review", "to": "2026-12-14"}
            ]
        });
        let diary = json!({"2026-12-11": {"notes": "", "tasks": [task]}});
        database
            .write(serde_json::from_value(diary).unwrap())
            .unwrap();
        let saved = &database.read().unwrap()["2026-12-11"]["tasks"][0];
        assert_eq!(saved["status"], "waiting");
        assert_eq!(saved["history"], task["history"]);

        let invalid = json!({"2026-12-11": {"notes": "", "tasks": [{
            "id": "f".repeat(32), "title": "Tarefa", "category": "", "status": "open",
            "history": [{"on": "2026-12-11", "kind": "renamed"}]
        }]}});
        assert!(serde_json::from_value::<Diary>(invalid).is_err());
    }

    #[test]
    fn migrates_a_released_version_four_database_to_reports() {
        let connection = Connection::open_in_memory().unwrap();
        for migration in [
            include_str!("../migrations/001_initial.sql"),
            include_str!("../migrations/002_closing_confirmation.sql"),
            include_str!("../migrations/003_attachments.sql"),
            include_str!("../migrations/004_openai_profile.sql"),
        ] {
            connection.execute_batch(migration).unwrap();
        }
        connection
            .execute_batch(
                "PRAGMA user_version = 4;
                 INSERT INTO days (date, notes) VALUES ('2026-12-01', 'Anotação');",
            )
            .unwrap();
        let database = Database::initialize(connection).unwrap();
        assert_eq!(database.read().unwrap()["2026-12-01"]["notes"], "Anotação");
        let connection = database.connection().unwrap();
        let version: u32 = connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .unwrap();
        let reports: i64 = connection
            .query_row("SELECT COUNT(*) FROM reports", [], |row| row.get(0))
            .unwrap();
        assert_eq!((version, reports), (9, 0));
    }

    #[test]
    fn merges_editor_changes_with_a_day_changed_by_sync() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        let day = |notes: &str| json!({"2026-12-11": {"notes": notes, "tasks": []}});
        let diary = |notes: &str| serde_json::from_value::<Diary>(day(notes)).unwrap();
        database.write(diary("Início")).unwrap();
        // A sync stored another device's text while the editor kept its own edit.
        database.write(diary("Início\nRemoto")).unwrap();
        let bases = BTreeMap::from([(
            "2026-12-11".parse().unwrap(),
            day("Início")["2026-12-11"].clone(),
        )]);
        let merged = database.save(diary("Início\nLocal"), bases).unwrap();
        let saved = database.read().unwrap();
        assert_eq!(merged["2026-12-11"]["notes"], saved["2026-12-11"]["notes"]);
        let notes = saved["2026-12-11"]["notes"].as_str().unwrap();
        assert!(notes.contains("Remoto") && notes.contains("Local"));

        // Without a base, the editor's version replaces the stored day.
        let plain = database.save(diary("Só local"), BTreeMap::new()).unwrap();
        assert!(plain.is_empty());
        assert_eq!(database.read().unwrap()["2026-12-11"]["notes"], "Só local");
    }

    #[test]
    fn preserves_task_order_and_rolls_back_a_failed_batch() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        let task = |id| json!({"id": id, "title": "Tarefa", "category": "Validação", "status": "open", "unblockedOn": "2026-12-01"});
        let first = "a".repeat(32);
        let second = "b".repeat(32);
        let mut classified = task(&second);
        classified["project"] = json!("Novo onboarding");
        let original = json!({
            "2026-12-01": {
                "notes": "Reunião",
                "tasks": [classified, task(&first)],
                "closing": [
                    {"kind": "decision", "text": "Decidido"},
                    {"kind": "decision", "text": "Adiar", "context": "Falta verba", "revisitOn": "2026-12-15"}
                ]
            }
        });
        database
            .write(serde_json::from_value(original).unwrap())
            .unwrap();
        let saved = database.read().unwrap();
        assert_eq!(saved["2026-12-01"]["tasks"][0]["id"], second);
        assert_eq!(
            saved["2026-12-01"]["tasks"][0]["project"],
            "Novo onboarding"
        );
        assert_eq!(saved["2026-12-01"]["tasks"][1]["category"], "Validação");
        assert!(saved["2026-12-01"]["tasks"][1].get("project").is_none());
        assert_eq!(saved["2026-12-01"]["tasks"][0]["unblockedOn"], "2026-12-01");
        assert_eq!(
            saved["2026-12-01"]["closing"][0],
            json!({"kind": "decision", "text": "Decidido"})
        );
        assert_eq!(saved["2026-12-01"]["closing"][1]["context"], "Falta verba");
        assert_eq!(saved["2026-12-01"]["closing"][1]["revisitOn"], "2026-12-15");

        let duplicate = json!({
            "2026-12-01": {"notes": "Alterado", "tasks": [task(&first)]},
            "2026-12-02": {"notes": "", "tasks": [task(&first)]}
        });
        assert!(database
            .write(serde_json::from_value(duplicate).unwrap())
            .is_err());
        assert_eq!(database.read().unwrap(), saved);
    }

    fn backup() -> Value {
        let source = json!({"date": "2026-12-11", "quote": "Reunião"});
        json!({
            "format": "rastro-backup", "version": 1, "exportedOn": "2026-12-26",
            "days": {"2026-12-11": {
                "notes": "Reunião", "closing": [{"kind": "decision", "text": "Adiar", "context": "Falta verba"}],
                "attachments": [{"name": "a.txt", "type": "text/plain", "data": "T2zDoQ=="}],
                "tasks": [{"id": "a".repeat(32), "title": "Tarefa", "category": "", "status": "waiting", "person": "Ana"}]
            }},
            "reports": [{
                "id": "b".repeat(32), "kind": "draft", "periodStart": "2026-12-01", "periodEnd": "2026-12-31",
                "createdOn": "2026-12-26", "data": {"audience": "Revisão", "items": [{"text": "Fluxo", "sources": []}]}
            }],
            "subjects": [{
                "id": "c".repeat(32), "name": "Migração", "aliases": [], "status": "active",
                "createdOn": "2026-12-11", "updatedOn": "2026-12-11",
                "timeline": [{"id": "d".repeat(32), "on": "2026-12-11", "text": "Começou", "sources": [source]}]
            }]
        })
    }

    fn counts(database: &Database) -> (usize, usize, usize) {
        (
            database.read().unwrap().as_object().unwrap().len(),
            database.load_reports().unwrap().len(),
            database.load_subjects().unwrap().len(),
        )
    }

    #[test]
    fn imports_a_full_backup_once_and_marks_it_for_sync() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        // A day whose content was removed does not block the import.
        let blank = json!({"2026-12-10": {"notes": " \n\u{a0}", "tasks": []}});
        database
            .write(serde_json::from_value(blank).unwrap())
            .unwrap();
        database
            .connection()
            .unwrap()
            .execute(
                "INSERT INTO sync_account (id, sync_key, cursor) VALUES (1, 'RSTR', 0)",
                [],
            )
            .unwrap();
        let file = backup();
        database.import(&file.to_string()).unwrap();
        assert_eq!(counts(&database), (2, 1, 1));
        let day = &database.read().unwrap()["2026-12-11"];
        assert_eq!(day["closing"], file["days"]["2026-12-11"]["closing"]);
        assert_eq!(
            day["attachments"],
            file["days"]["2026-12-11"]["attachments"]
        );
        assert_eq!(day["tasks"][0]["person"], "Ana");
        assert_eq!(
            serde_json::to_value(database.load_reports().unwrap()).unwrap(),
            file["reports"]
        );
        assert_eq!(
            serde_json::to_value(database.load_subjects().unwrap()).unwrap(),
            file["subjects"]
        );
        let dirty: i64 = database
            .connection()
            .unwrap()
            .query_row(
                "SELECT COUNT(*) FROM sync_state WHERE dirty = 1",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(dirty, 2);
        assert_eq!(database.import(&file.to_string()).unwrap_err(), NOT_EMPTY);
        assert_eq!(counts(&database), (2, 1, 1));
    }

    #[test]
    fn imports_a_file_with_only_the_days() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        database.import(&backup()["days"].to_string()).unwrap();
        assert_eq!(counts(&database), (1, 0, 0));
    }

    #[test]
    fn an_invalid_backup_changes_nothing() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        let invalid = [
            ("/version", json!(2)),
            ("/format", json!("outro")),
            ("/days/2026-12-11/tasks/0/id", json!("curto")),
            ("/days/2026-12-11/attachments/0/data", json!("===")),
            ("/days/2026-12-11/closing/0/kind", json!("outro")),
            ("/reports/0/data/items", json!([])),
            ("/subjects/0/timeline/0/sources", json!([])),
        ];
        for (path, value) in invalid {
            let mut file = backup();
            *file.pointer_mut(path).unwrap() = value;
            assert_eq!(
                database.import(&file.to_string()).unwrap_err(),
                INVALID_BACKUP,
                "{path}"
            );
        }
        let mut repeated = backup();
        let report = repeated["reports"][0].clone();
        repeated["reports"].as_array_mut().unwrap().push(report);
        for file in [repeated.to_string(), "{".into(), "[]".into(), "null".into()] {
            assert_eq!(database.import(&file).unwrap_err(), INVALID_BACKUP);
        }
        assert_eq!(counts(&database), (0, 0, 0));
    }

    #[test]
    fn serializes_and_imports_completion_note_omitting_when_none() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        let with_note = json!({
            "id": "e".repeat(32),
            "title": "Publicar guia",
            "category": "",
            "status": "done",
            "completedOn": "2026-12-11",
            "completionNote": "Publicado no portal interno\nLink validado com o time"
        });
        let without_note = json!({
            "id": "f".repeat(32),
            "title": "Revisar texto",
            "category": "",
            "status": "done",
            "completedOn": "2026-12-11"
        });
        let diary = json!({
            "2026-12-11": {
                "notes": "",
                "tasks": [with_note, without_note]
            }
        });
        database
            .write(serde_json::from_value(diary.clone()).unwrap())
            .unwrap();
        let saved = database.read().unwrap();
        assert_eq!(
            saved["2026-12-11"]["tasks"][0]["completionNote"],
            "Publicado no portal interno\nLink validado com o time"
        );
        assert!(saved["2026-12-11"]["tasks"][1].get("completionNote").is_none());

        let imported = Database::open(Path::new(":memory:")).unwrap();
        let mut full_backup = backup();
        full_backup["days"]["2026-12-11"]["tasks"] = diary["2026-12-11"]["tasks"].clone();
        imported.import(&full_backup.to_string()).unwrap();
        let loaded = imported.read().unwrap();
        assert_eq!(
            loaded["2026-12-11"]["tasks"][0]["completionNote"],
            "Publicado no portal interno\nLink validado com o time"
        );
        assert!(loaded["2026-12-11"]["tasks"][1].get("completionNote").is_none());
    }
}
