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

pub type Diary = BTreeMap<NaiveDate, Day>;

#[derive(Deserialize, Serialize)]
pub struct Day {
    notes: String,
    tasks: Vec<Task>,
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
    review_on: Option<NaiveDate>,
    deferrals: Option<u32>,
    moved_to: Option<NaiveDate>,
    source: Option<Source>,
    question: Option<String>,
    person: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    history: Option<Vec<TaskEvent>>,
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
struct ClosingItem {
    kind: String,
    text: String,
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
        if version > 4 {
            return Err(rusqlite::Error::InvalidQuery);
        }
        if version == 0 {
            migration.execute_batch(include_str!("../migrations/001_initial.sql"))?;
        }
        if version < 2 {
            migration.execute_batch(include_str!("../migrations/002_closing_confirmation.sql"))?;
        }
        if version < 3 {
            migration.execute_batch(include_str!("../migrations/003_openai_profile.sql"))?;
        }
        if version < 4 {
            migration.execute_batch(include_str!("../migrations/004_reports.sql"))?;
            migration.pragma_update(None, "user_version", 4)?;
        }
        migration.commit()?;
        Ok(Self(Mutex::new(connection)))
    }

    fn write(&self, changes: Diary, import: bool) -> Result<(), Box<dyn std::error::Error>> {
        let mut connection = self.connection()?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        if import
            && transaction.query_row("SELECT EXISTS(SELECT 1 FROM days)", [], |row| {
                row.get::<_, bool>(0)
            })?
        {
            return Err("A importação precisa de um diário vazio.".into());
        }
        for date in changes.keys() {
            let date = date.to_string();
            transaction.execute("DELETE FROM tasks WHERE day = ?1", [&date])?;
            transaction.execute("DELETE FROM closing_items WHERE day = ?1", [&date])?;
        }
        for (date, entry) in changes {
            let date = date.to_string();
            transaction.execute(
                "INSERT INTO days (date, notes, closing_confirmed) VALUES (?1, ?2, ?3)
                 ON CONFLICT(date) DO UPDATE SET notes = excluded.notes,
                     closing_confirmed = excluded.closing_confirmed",
                params![date, entry.notes, entry.closing.is_some()],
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
                    "INSERT INTO closing_items (day, position, kind, text) VALUES (?1, ?2, ?3, ?4)",
                    params![date, i64::try_from(position)?, item.kind, item.text],
                )?;
            }
        }
        transaction.commit()?;
        Ok(())
    }

    fn read(&self) -> Result<Value, Box<dyn std::error::Error>> {
        let connection = self.connection()?;
        // The ORDER BY clauses inside the aggregates preserve the editor's list order.
        let data: String = connection.query_row(
            "SELECT json_group_object(date, json_patch(json_object(
                'notes', notes,
                'tasks', json((SELECT json_group_array(json(data) ORDER BY position) FROM tasks WHERE day = days.date))
             ), CASE WHEN closing_confirmed THEN json_object(
                'closing', json((SELECT json_group_array(json_object('kind', kind, 'text', text) ORDER BY position)
                            FROM closing_items WHERE day = days.date))
             ) ELSE '{}' END)) FROM days",
            [],
            |row| row.get(0),
        )?;
        Ok(serde_json::from_str(&data)?)
    }
}

#[tauri::command]
pub fn load_diary(database: State<'_, Database>) -> Result<Value, String> {
    database
        .read()
        .map_err(|_| "Não foi possível abrir o diário.".into())
}

#[tauri::command]
pub fn save_diary(database: State<'_, Database>, changes: Diary) -> Result<(), String> {
    database
        .write(changes, false)
        .map_err(|_| "Não foi possível salvar o diário.".into())
}

#[tauri::command]
pub fn import_diary(database: State<'_, Database>, entries: Diary) -> Result<(), String> {
    database
        .write(entries, true)
        .map_err(|_| "Não foi possível importar. Confira o arquivo e use um diário vazio.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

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
            .write(serde_json::from_value(closing).unwrap(), false)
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
            .write(serde_json::from_value(diary).unwrap(), false)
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
    fn migrates_a_version_three_database_to_reports() {
        let connection = Connection::open_in_memory().unwrap();
        for migration in [
            include_str!("../migrations/001_initial.sql"),
            include_str!("../migrations/002_closing_confirmation.sql"),
            include_str!("../migrations/003_openai_profile.sql"),
        ] {
            connection.execute_batch(migration).unwrap();
        }
        connection
            .execute_batch(
                "PRAGMA user_version = 3;
                 INSERT INTO days VALUES ('2026-12-01', 'Anotação', 0);",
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
        assert_eq!((version, reports), (4, 0));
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
                "closing": [{"kind": "decision", "text": "Decidido"}]
            }
        });
        database
            .write(serde_json::from_value(original).unwrap(), true)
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
        assert_eq!(saved["2026-12-01"]["closing"][0]["text"], "Decidido");

        let duplicate = json!({
            "2026-12-01": {"notes": "Alterado", "tasks": [task(&first)]},
            "2026-12-02": {"notes": "", "tasks": [task(&first)]}
        });
        assert!(database
            .write(serde_json::from_value(duplicate).unwrap(), false)
            .is_err());
        assert_eq!(database.read().unwrap(), saved);
        assert!(database.write(Diary::new(), true).is_err());
    }
}
