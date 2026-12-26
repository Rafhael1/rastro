//! Memória de assuntos: cada assunto tem nome, apelidos, um resumo e uma linha do tempo
//! com fontes no diário. Uma pessoa é um assunto com `kind: "person"` e um papel opcional.
//! A sincronização envia o acervo inteiro em um cofre próprio.

use std::collections::HashSet;

use chrono::NaiveDate;
use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::diary::Database;

#[derive(Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Subject {
    id: String,
    name: String,
    aliases: Vec<String>,
    status: SubjectStatus,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    kind: Option<SubjectKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    role: Option<String>,
    created_on: NaiveDate,
    updated_on: NaiveDate,
    #[serde(skip_serializing_if = "Option::is_none")]
    summary: Option<Summary>,
    timeline: Vec<Entry>,
}

#[derive(Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
enum SubjectStatus {
    Active,
    Archived,
}

/// Sem `kind`, o registro é um assunto, como todos os registros anteriores às pessoas.
#[derive(Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
enum SubjectKind {
    Person,
}

#[derive(Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Summary {
    text: String,
    as_of: NaiveDate,
    sources: Vec<Source>,
}

#[derive(Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Entry {
    id: String,
    on: NaiveDate,
    text: String,
    sources: Vec<Source>,
}

/// Aponta para o trecho do diário que sustenta a entrada.
#[derive(Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Source {
    date: NaiveDate,
    quote: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    task_id: Option<String>,
}

fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn valid_text(text: &str, limit: usize) -> bool {
    !text.trim().is_empty() && text.chars().count() <= limit
}

fn valid_sources(sources: &[Source]) -> bool {
    !sources.is_empty()
        && sources.iter().all(|source| {
            source.quote.chars().count() <= 1000 && source.task_id.as_deref().is_none_or(valid_id)
        })
}

impl Subject {
    fn valid(&self) -> bool {
        let mut entries = HashSet::new();
        valid_id(&self.id)
            && valid_text(&self.name, 120)
            && self.aliases.len() <= 20
            && self.aliases.iter().all(|alias| valid_text(alias, 120))
            && self.updated_on >= self.created_on
            && self
                .role
                .as_deref()
                .is_none_or(|role| self.kind == Some(SubjectKind::Person) && valid_text(role, 120))
            && self.summary.as_ref().is_none_or(|summary| {
                valid_text(&summary.text, 2000) && valid_sources(&summary.sources)
            })
            && self.timeline.iter().all(|entry| {
                valid_id(&entry.id)
                    && entries.insert(entry.id.as_str())
                    && valid_text(&entry.text, 1000)
                    && valid_sources(&entry.sources)
            })
    }
}

impl Database {
    pub(crate) fn load_subjects(&self) -> Result<Vec<Subject>, Box<dyn std::error::Error>> {
        let connection = self.connection()?;
        let mut statement = connection.prepare("SELECT data FROM subjects ORDER BY id")?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        let mut subjects = Vec::new();
        for row in rows {
            subjects.push(serde_json::from_str(&row?)?);
        }
        Ok(subjects)
    }

    fn save_subjects(&self, subjects: Vec<Subject>) -> Result<(), Box<dyn std::error::Error>> {
        let mut connection = self.connection()?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        replace_subjects(&transaction, &subjects)?;
        transaction.commit()?;
        Ok(())
    }
}

/// Substitui o acervo inteiro, como a interface, a sincronização e a importação o enviam.
pub(crate) fn replace_subjects(
    transaction: &Connection,
    subjects: &[Subject],
) -> Result<(), Box<dyn std::error::Error>> {
    let mut ids = HashSet::new();
    if !subjects
        .iter()
        .all(|subject| subject.valid() && ids.insert(subject.id.as_str()))
    {
        return Err("Linha do tempo inválida.".into());
    }
    transaction.execute("DELETE FROM subjects", [])?;
    for subject in subjects {
        transaction.execute(
            "INSERT INTO subjects (id, data) VALUES (?1, ?2)",
            params![subject.id, serde_json::to_string(subject)?],
        )?;
    }
    Ok(())
}

#[tauri::command]
pub fn load_subjects(database: State<'_, Database>) -> Result<Vec<Subject>, String> {
    database
        .load_subjects()
        .map_err(|_| "Não foi possível abrir as linhas do tempo.".into())
}

#[tauri::command]
pub fn save_subjects(database: State<'_, Database>, subjects: Vec<Subject>) -> Result<(), String> {
    database
        .save_subjects(subjects)
        .map_err(|_| "Não foi possível salvar as linhas do tempo.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::path::Path;

    fn subject(id: char, timeline: Value) -> Subject {
        serde_json::from_value(json!({
            "id": id.to_string().repeat(32), "name": "Migração do banco", "aliases": ["Postgres 16"],
            "status": "active", "createdOn": "2026-11-25", "updatedOn": "2026-12-20",
            "summary": {"text": "Migração em andamento.", "asOf": "2026-12-20",
                "sources": [{"date": "2026-12-20", "quote": "O Postgres travou"}]},
            "timeline": timeline
        }))
        .unwrap()
    }

    fn entry(id: char) -> Value {
        json!({"id": id.to_string().repeat(32), "on": "2026-11-25", "text": "Migração começou.",
            "sources": [{"date": "2026-11-25", "quote": "Começamos a migração", "taskId": "d".repeat(32)}]})
    }

    #[test]
    fn saves_and_replaces_subjects() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        database
            .save_subjects(vec![
                subject('a', json!([entry('e')])),
                subject('b', json!([])),
            ])
            .unwrap();
        let saved = database.load_subjects().unwrap();
        assert_eq!(
            saved,
            vec![subject('a', json!([entry('e')])), subject('b', json!([]))]
        );

        database
            .save_subjects(vec![subject('b', json!([]))])
            .unwrap();
        assert_eq!(
            database.load_subjects().unwrap(),
            vec![subject('b', json!([]))]
        );
    }

    #[test]
    fn rejects_invalid_subjects_without_changing_the_saved_ones() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        database
            .save_subjects(vec![subject('a', json!([]))])
            .unwrap();
        let unsourced =
            json!([{"id": "e".repeat(32), "on": "2026-11-25", "text": "Sem fonte", "sources": []}]);
        for invalid in [
            vec![subject('a', json!([entry('e'), entry('e')]))],
            vec![subject('a', unsourced)],
            vec![subject('a', json!([])), subject('a', json!([]))],
        ] {
            assert!(database.save_subjects(invalid).is_err());
        }
        let mut renamed = subject('a', json!([]));
        renamed.name = " ".into();
        assert!(database.save_subjects(vec![renamed]).is_err());
        assert!(serde_json::from_value::<Subject>(json!({
            "id": "a".repeat(32), "name": "X", "aliases": [], "status": "paused",
            "createdOn": "2026-11-25", "updatedOn": "2026-11-25", "timeline": []
        }))
        .is_err());
        assert_eq!(
            database.load_subjects().unwrap(),
            vec![subject('a', json!([]))]
        );
    }

    #[test]
    fn keeps_people_and_accepts_a_role_only_for_them() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        let mut person = subject('a', json!([entry('e')]));
        person.kind = Some(SubjectKind::Person);
        person.role = Some("PM do Projeto X".into());
        database.save_subjects(vec![person]).unwrap();
        let [saved] = <[Subject; 1]>::try_from(database.load_subjects().unwrap()).unwrap();
        assert_eq!(saved.kind, Some(SubjectKind::Person));
        assert_eq!(saved.role.as_deref(), Some("PM do Projeto X"));

        let mut topic = subject('b', json!([]));
        topic.role = Some("PM".into());
        assert!(database.save_subjects(vec![topic]).is_err());
        let mut blank = subject('c', json!([]));
        blank.kind = Some(SubjectKind::Person);
        blank.role = Some(" ".into());
        assert!(database.save_subjects(vec![blank]).is_err());
        assert_eq!(database.load_subjects().unwrap().len(), 1);
    }
}
