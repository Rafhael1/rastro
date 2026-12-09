use std::fs;
use std::io::ErrorKind;
use std::path::Path;

use rusqlite::{params, OptionalExtension, Row, TransactionBehavior};

use crate::diary::Database;
use serde::{Deserialize, Serialize};
use tauri::State;

pub const DEFAULT_MODEL: &str = "gpt-6-luna";
const MODELS: [&str; 3] = [DEFAULT_MODEL, "gpt-5.4-mini", "gpt-5.4-nano"];

#[derive(Deserialize)]
pub struct Profile {
    #[serde(deserialize_with = "load_saved_model")]
    pub model: String,
    pub api_key: Option<String>,
}

impl Default for Profile {
    fn default() -> Self {
        Self {
            model: DEFAULT_MODEL.into(),
            api_key: None,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileView {
    model: String,
    models: [&'static str; 3],
    has_key: bool,
}

impl From<Profile> for ProfileView {
    fn from(profile: Profile) -> Self {
        Self {
            model: profile.model,
            models: MODELS,
            has_key: profile.api_key.is_some(),
        }
    }
}

impl Database {
    pub fn migrate_openai_profile(&self, path: &Path) -> Result<(), String> {
        let bytes = match fs::read(path) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err("Não foi possível ler openai-profile.json.".into()),
        };
        let profile: Profile = serde_json::from_slice(&bytes)
            .map_err(|_| "openai-profile.json está inválido. Mova o arquivo e reabra o Rastro.")?;
        self.connection()?
            .execute(
                "INSERT INTO openai_profile (id, model, api_key) VALUES (1, ?1, ?2)
                 ON CONFLICT(id) DO NOTHING",
                params![profile.model, profile.api_key],
            )
            .map_err(|_| "Não foi possível migrar o perfil local da OpenAI.")?;
        match fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
            Err(_) => Err("Não foi possível remover openai-profile.json após a migração.".into()),
        }
    }

    pub fn load_openai_profile(&self) -> Result<Profile, String> {
        let profile = self
            .connection()?
            .query_row(
                "SELECT model, api_key FROM openai_profile WHERE id = 1",
                [],
                read_profile,
            )
            .optional()
            .map_err(|_| "Não foi possível ler o perfil da OpenAI no SQLite.")?
            .unwrap_or_default();
        Ok(Profile {
            model: normalize_saved_model(profile.model)?,
            api_key: profile.api_key,
        })
    }

    pub fn draft_openai_profile(
        &self,
        model: String,
        api_key: Option<String>,
    ) -> Result<Profile, String> {
        let model = validate_model(model)?;
        let api_key = match api_key {
            Some(key) => Some(validate_key(&key)?),
            None => self.load_openai_profile()?.api_key,
        };
        Ok(Profile { model, api_key })
    }

    fn save_openai_profile(
        &self,
        model: String,
        api_key: Option<String>,
    ) -> Result<Profile, String> {
        let model = validate_model(model)?;
        let api_key = api_key.as_deref().map(validate_key).transpose()?;
        let error = "Não foi possível salvar o perfil da OpenAI no SQLite.";
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| error)?;
        let profile = transaction
            .query_row(
                "INSERT INTO openai_profile (id, model, api_key) VALUES (1, ?1, ?2)
                 ON CONFLICT(id) DO UPDATE SET model = excluded.model,
                     api_key = COALESCE(excluded.api_key, openai_profile.api_key)
                 RETURNING model, api_key",
                params![model, api_key],
                read_profile,
            )
            .map_err(|_| error)?;
        transaction.commit().map_err(|_| error)?;
        Ok(profile)
    }

    fn remove_openai_key(&self) -> Result<Profile, String> {
        let error = "Não foi possível remover a chave da OpenAI do SQLite.";
        let mut connection = self.connection()?;
        let transaction = connection
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|_| error)?;
        let model = transaction
            .query_row(
                "UPDATE openai_profile SET api_key = NULL WHERE id = 1 RETURNING model",
                [],
                |row| row.get(0),
            )
            .optional()
            .map_err(|_| error)?;
        let model = normalize_saved_model(model.unwrap_or_else(|| DEFAULT_MODEL.into()))?;
        transaction.commit().map_err(|_| error)?;
        Ok(Profile {
            model,
            api_key: None,
        })
    }
}

fn read_profile(row: &Row<'_>) -> rusqlite::Result<Profile> {
    Ok(Profile {
        model: row.get(0)?,
        api_key: row.get(1)?,
    })
}

fn load_saved_model<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<String, D::Error> {
    normalize_saved_model(String::deserialize(deserializer)?).map_err(serde::de::Error::custom)
}

fn normalize_saved_model(model: String) -> Result<String, String> {
    if ["gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.2-astra", "gpt-5.4"].contains(&model.as_str()) {
        return Ok(DEFAULT_MODEL.into());
    }
    validate_model(model)
}

fn validate_model(model: String) -> Result<String, String> {
    if !MODELS.contains(&model.as_str()) {
        return Err("Selecione um modelo disponível no Rastro.".into());
    }
    Ok(model)
}

fn validate_key(key: &str) -> Result<String, String> {
    let key = key.trim();
    if key.starts_with("sk-")
        && key.len() > 3
        && key.len() <= 512
        && key
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
    {
        return Ok(key.into());
    }
    Err("Cole uma chave de API do projeto na plataforma OpenAI.".into())
}

#[tauri::command]
pub async fn get_openai_profile(database: State<'_, Database>) -> Result<ProfileView, String> {
    Ok(database.load_openai_profile()?.into())
}

#[tauri::command]
pub async fn save_openai_profile(
    database: State<'_, Database>,
    model: String,
    api_key: Option<String>,
) -> Result<ProfileView, String> {
    Ok(database.save_openai_profile(model, api_key)?.into())
}

#[tauri::command]
pub async fn remove_openai_key(database: State<'_, Database>) -> Result<ProfileView, String> {
    Ok(database.remove_openai_key()?.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_and_removes_the_key_across_restarts() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("rastro.sqlite3");
        let database = Database::open(&path).unwrap();
        let initial = database.load_openai_profile().unwrap();
        assert_eq!(initial.model, DEFAULT_MODEL);
        assert!(initial.api_key.is_none());

        database
            .save_openai_profile(DEFAULT_MODEL.into(), Some("sk-proj-fixture".into()))
            .unwrap();
        drop(database);

        let database = Database::open(&path).unwrap();
        assert!(ProfileView::from(database.load_openai_profile().unwrap()).has_key);
        database
            .save_openai_profile("gpt-5.4-mini".into(), None)
            .unwrap();
        assert_eq!(
            database
                .draft_openai_profile("gpt-5.4-mini".into(), None)
                .unwrap()
                .api_key
                .as_deref(),
            Some("sk-proj-fixture")
        );

        database.remove_openai_key().unwrap();
        drop(database);

        let profile = Database::open(&path)
            .unwrap()
            .load_openai_profile()
            .unwrap();
        assert_eq!(profile.model, "gpt-5.4-mini");
        assert!(profile.api_key.is_none());
    }

    #[test]
    fn migrates_the_json_profile_once() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("openai-profile.json");
        let json = r#"{"model":"gpt-5.4-nano","api_key":"sk-proj-fixture"}"#;
        fs::write(&path, json).unwrap();
        let database = Database::open(&directory.path().join("rastro.sqlite3")).unwrap();

        database.migrate_openai_profile(&path).unwrap();
        assert!(!path.exists());
        let profile = database.load_openai_profile().unwrap();
        assert_eq!(profile.model, "gpt-5.4-nano");
        assert_eq!(profile.api_key.as_deref(), Some("sk-proj-fixture"));

        database.remove_openai_key().unwrap();
        fs::write(&path, json).unwrap();
        database.migrate_openai_profile(&path).unwrap();
        assert!(!path.exists());
        assert!(database.load_openai_profile().unwrap().api_key.is_none());
    }

    #[test]
    fn preserves_a_malformed_legacy_file_for_recovery() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("openai-profile.json");
        fs::write(&path, "{").unwrap();
        let database = Database::open(&directory.path().join("rastro.sqlite3")).unwrap();

        assert!(database.migrate_openai_profile(&path).is_err());
        assert!(path.exists());
        assert!(database.load_openai_profile().unwrap().api_key.is_none());
    }

    #[test]
    fn exposes_model_and_key_status_without_returning_the_key() {
        let key = validate_key("  sk-proj-test_fixture  ").unwrap();
        let model = validate_model("gpt-5.4-mini".into()).unwrap();
        let profile = Profile {
            model,
            api_key: Some(key),
        };
        let view = serde_json::to_value(ProfileView::from(profile)).unwrap();
        assert_eq!(view["hasKey"], true);
        assert_eq!(view["model"], "gpt-5.4-mini");
        assert!(!view.to_string().contains("test_fixture"));
        assert!(validate_key("sk-test\nforged").is_err());
        assert!(validate_model("text-embedding-3-small".into()).is_err());
    }

    #[test]
    fn migrates_removed_models_to_luna_and_preserves_mini_and_nano() {
        for model in ["gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.2-astra", "gpt-5.4"] {
            let profile: Profile = serde_json::from_value(serde_json::json!({
                "model": model, "api_key": "sk-proj-fixture"
            }))
            .unwrap();
            assert_eq!(profile.model, DEFAULT_MODEL);
            assert_eq!(profile.api_key.as_deref(), Some("sk-proj-fixture"));
            assert!(validate_model(model.into()).is_err());
        }
        for model in MODELS {
            let profile: Profile = serde_json::from_value(serde_json::json!({
                "model": model, "api_key": null
            }))
            .unwrap();
            assert_eq!(profile.model, model);
        }
    }
}
