use std::collections::HashSet;

use chrono::NaiveDate;
use rusqlite::{params, Connection, OptionalExtension, TransactionBehavior};
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::diary::Database;

#[derive(Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    id: String,
    kind: ReportKind,
    period_start: NaiveDate,
    period_end: NaiveDate,
    created_on: NaiveDate,
    data: ReportData,
}

#[derive(Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "lowercase")]
enum ReportKind {
    Week,
    Draft,
}

impl ReportKind {
    fn as_str(&self) -> &'static str {
        match self {
            Self::Week => "week",
            Self::Draft => "draft",
        }
    }
}

#[derive(Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct ReportData {
    #[serde(skip_serializing_if = "Option::is_none")]
    audience: Option<String>,
    items: Vec<ReportItem>,
    #[serde(skip_serializing_if = "Option::is_none")]
    final_text: Option<String>,
}

#[derive(Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct ReportItem {
    text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    section: Option<String>,
    sources: Vec<ReportSource>,
}

/// A snapshot of the record cited by the AI, kept so the report stays readable after edits.
#[derive(Deserialize, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
struct ReportSource {
    date: NaiveDate,
    text: String,
    quote: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    task_id: Option<String>,
}

fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|byte| byte.is_ascii_hexdigit())
}

impl Database {
    pub(crate) fn load_reports(&self) -> Result<Vec<Report>, Box<dyn std::error::Error>> {
        let connection = self.connection()?;
        let mut statement = connection.prepare(
            "SELECT json_object('id', id, 'kind', kind, 'periodStart', period_start,
                 'periodEnd', period_end, 'createdOn', created_on, 'data', json(data))
             FROM reports ORDER BY period_start DESC, created_on DESC, rowid DESC",
        )?;
        let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
        let mut reports = Vec::new();
        for row in rows {
            reports.push(serde_json::from_str(&row?)?);
        }
        Ok(reports)
    }

    fn save_report(&self, report: Report) -> Result<(), Box<dyn std::error::Error>> {
        let mut connection = self.connection()?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let id = report.id.clone();
        upsert_report(&transaction, report)?;
        crate::sync::mark_dirty(&transaction, "report", &[id])?;
        transaction.commit()?;
        Ok(())
    }

    fn delete_report(&self, id: &str) -> Result<(), Box<dyn std::error::Error>> {
        let mut connection = self.connection()?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        transaction.execute("DELETE FROM reports WHERE id = ?1", [id])?;
        crate::sync::mark_dirty(&transaction, "report", &[id.to_string()])?;
        transaction.commit()?;
        Ok(())
    }
}

/// Saves the reports of a backup inside the caller's transaction, as other saves do.
pub(crate) fn import_reports(
    transaction: &Connection,
    reports: Vec<Report>,
) -> Result<(), Box<dyn std::error::Error>> {
    let ids: Vec<String> = reports.iter().map(|report| report.id.clone()).collect();
    if ids.iter().collect::<HashSet<_>>().len() != ids.len() {
        return Err("Relatório repetido.".into());
    }
    for report in reports {
        upsert_report(transaction, report)?;
    }
    crate::sync::mark_dirty(transaction, "report", &ids)?;
    Ok(())
}

pub(crate) fn upsert_report(
    connection: &Connection,
    report: Report,
) -> Result<(), Box<dyn std::error::Error>> {
    if !valid_id(&report.id) {
        return Err("Identificador de relatório inválido.".into());
    }
    if report.period_end < report.period_start || report.data.items.is_empty() {
        return Err("Relatório incompleto.".into());
    }
    connection.execute(
        "INSERT INTO reports (id, kind, period_start, period_end, created_on, data)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET data = excluded.data",
        params![
            report.id,
            report.kind.as_str(),
            report.period_start.to_string(),
            report.period_end.to_string(),
            report.created_on.to_string(),
            serde_json::to_string(&report.data)?,
        ],
    )?;
    Ok(())
}

/// The report as the interface reads it, or `None` after it was deleted.
pub(crate) fn read_report(
    connection: &Connection,
    id: &str,
) -> Result<Option<String>, Box<dyn std::error::Error>> {
    Ok(connection
        .query_row(
            "SELECT json_object('id', id, 'kind', kind, 'periodStart', period_start,
                 'periodEnd', period_end, 'createdOn', created_on, 'data', json(data))
             FROM reports WHERE id = ?1",
            [id],
            |row| row.get(0),
        )
        .optional()?)
}

#[tauri::command]
pub fn load_reports(database: State<'_, Database>) -> Result<Vec<Report>, String> {
    database
        .load_reports()
        .map_err(|_| "Não foi possível abrir os resumos salvos.".into())
}

#[tauri::command]
pub fn save_report(database: State<'_, Database>, report: Report) -> Result<(), String> {
    database
        .save_report(report)
        .map_err(|_| "Não foi possível salvar o resumo.".into())
}

#[tauri::command]
pub fn delete_report(database: State<'_, Database>, id: String) -> Result<(), String> {
    database
        .delete_report(&id)
        .map_err(|_| "Não foi possível excluir o resumo.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::path::Path;

    fn report(id: &str, items: serde_json::Value) -> Report {
        serde_json::from_value(json!({
            "id": id, "kind": "draft", "periodStart": "2026-12-07", "periodEnd": "2026-12-13",
            "createdOn": "2026-12-11",
            "data": {"audience": "Reunião 1:1", "items": items, "finalText": "Entregas\n• Fluxo"}
        }))
        .unwrap()
    }

    #[test]
    fn saves_updates_and_deletes_reports_with_source_snapshots() {
        let database = Database::open(Path::new(":memory:")).unwrap();
        let id = "c".repeat(32);
        let items = json!([{"text": "Fluxo validado", "section": "Entregas",
            "sources": [{"date": "2026-12-09", "text": "Concluída: Validar fluxo", "quote": "", "taskId": "d".repeat(32)}]}]);
        database.save_report(report(&id, items.clone())).unwrap();
        database.save_report(report(&id, items)).unwrap();
        let saved = database.load_reports().unwrap();
        assert_eq!(saved.len(), 1);
        assert_eq!(
            saved[0].data.items[0].sources[0].text,
            "Concluída: Validar fluxo"
        );
        assert_eq!(
            saved[0].data.final_text.as_deref(),
            Some("Entregas\n• Fluxo")
        );

        assert!(database.save_report(report("x", json!([]))).is_err());
        assert!(database
            .save_report(report(&"e".repeat(32), json!([])))
            .is_err());
        assert!(serde_json::from_value::<Report>(json!({
            "id": id, "kind": "review", "periodStart": "2026-12-07", "periodEnd": "2026-12-13",
            "createdOn": "2026-12-11", "data": {"items": []}
        }))
        .is_err());

        database.delete_report(&id).unwrap();
        assert!(database.load_reports().unwrap().is_empty());
    }
}
