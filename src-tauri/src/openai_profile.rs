use std::sync::{Mutex, MutexGuard};

use keyring::Entry;
use serde::{Deserialize, Serialize};
use tauri::State;

pub const DEFAULT_MODEL: &str = "gpt-6-luna";
const MODELS: [&str; 3] = [DEFAULT_MODEL, "gpt-5.4-mini", "gpt-5.4-nano"];
const ACCOUNT: &str = "openai-profile";

#[derive(Clone, Deserialize, Serialize)]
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

#[derive(Default)]
struct ProfileSession(Option<Profile>);

impl ProfileSession {
    fn load(&mut self, read: impl FnOnce() -> Result<Profile, String>) -> Result<Profile, String> {
        if let Some(profile) = &self.0 {
            return Ok(profile.clone());
        }
        let profile = read()?;
        self.0 = Some(profile.clone());
        Ok(profile)
    }

    fn commit(
        &mut self,
        profile: Profile,
        write: impl FnOnce(&Profile) -> Result<(), String>,
    ) -> Result<Profile, String> {
        write(&profile)?;
        self.0 = Some(profile.clone());
        Ok(profile)
    }
}

pub struct ProfileStore {
    service: String,
    session: Mutex<ProfileSession>,
}

impl ProfileStore {
    pub fn new(service: String) -> Self {
        Self {
            service,
            session: Mutex::default(),
        }
    }

    fn session(&self) -> Result<MutexGuard<'_, ProfileSession>, String> {
        self.session
            .lock()
            .map_err(|_| "Reabra o Rastro para acessar o perfil da OpenAI.".into())
    }

    pub fn load(&self) -> Result<Profile, String> {
        self.session()?.load(|| self.read_keychain())
    }

    fn credential(&self) -> Result<Entry, String> {
        Entry::new(&self.service, ACCOUNT)
            .map_err(|_| "Não foi possível acessar o cofre de credenciais do sistema.".into())
    }

    fn read_keychain(&self) -> Result<Profile, String> {
        match self.credential()?.get_secret() {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| {
                "Não foi possível ler o perfil da OpenAI no cofre de credenciais do sistema.".into()
            }),
            Err(keyring::Error::NoEntry) => Ok(Profile::default()),
            Err(_) => Err("Não foi possível acessar o cofre de credenciais do sistema.".into()),
        }
    }

    fn write_keychain(&self, profile: &Profile) -> Result<(), String> {
        let bytes = serde_json::to_vec(profile)
            .map_err(|_| "Não foi possível preparar o perfil da OpenAI.")?;
        self.credential()?.set_secret(&bytes).map_err(|_| {
            "Não foi possível salvar o perfil no cofre de credenciais do sistema.".into()
        })
    }

    pub fn draft(&self, model: String, api_key: Option<String>) -> Result<Profile, String> {
        let model = validate_model(model)?;
        let api_key = match api_key {
            Some(key) => Some(validate_key(&key)?),
            None => self.load()?.api_key,
        };
        Ok(Profile { model, api_key })
    }

    fn save(&self, model: String, api_key: Option<String>) -> Result<Profile, String> {
        let model = validate_model(model)?;
        let mut session = self.session()?;
        let api_key = match api_key {
            Some(key) => Some(validate_key(&key)?),
            None => session.load(|| self.read_keychain())?.api_key,
        };
        session.commit(Profile { model, api_key }, |profile| {
            self.write_keychain(profile)
        })
    }

    fn remove_key(&self) -> Result<Profile, String> {
        let mut session = self.session()?;
        let mut profile = session.load(|| self.read_keychain())?;
        profile.api_key = None;
        session.commit(profile, |profile| self.write_keychain(profile))
    }
}

fn load_saved_model<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<String, D::Error> {
    let model = String::deserialize(deserializer)?;
    if ["gpt-6.1-terra", "gpt-6.2-sol", "gpt-6.2-astra", "gpt-5.4"].contains(&model.as_str()) {
        return Ok(DEFAULT_MODEL.into());
    }
    validate_model(model).map_err(serde::de::Error::custom)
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
pub async fn get_openai_profile(store: State<'_, ProfileStore>) -> Result<ProfileView, String> {
    Ok(store.load()?.into())
}

#[tauri::command]
pub async fn save_openai_profile(
    store: State<'_, ProfileStore>,
    model: String,
    api_key: Option<String>,
) -> Result<ProfileView, String> {
    Ok(store.save(model, api_key)?.into())
}

#[tauri::command]
pub async fn remove_openai_key(store: State<'_, ProfileStore>) -> Result<ProfileView, String> {
    Ok(store.remove_key()?.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shares_one_authorized_read_across_settings_and_ai() {
        let store = ProfileStore::new("rastro-test-unused".into());
        let mut session = store.session().unwrap();
        assert!(session.load(|| Err("Acesso negado".into())).is_err());
        session
            .load(|| {
                Ok(Profile {
                    model: DEFAULT_MODEL.into(),
                    api_key: Some("sk-proj-fixture".into()),
                })
            })
            .unwrap();
        drop(session);

        assert!(ProfileView::from(store.load().unwrap()).has_key);
        assert_eq!(
            store.load().unwrap().api_key.as_deref(),
            Some("sk-proj-fixture")
        );
        assert_eq!(
            store
                .draft(DEFAULT_MODEL.into(), None)
                .unwrap()
                .api_key
                .as_deref(),
            Some("sk-proj-fixture")
        );
    }

    #[test]
    fn updates_the_session_only_after_persisting_a_key_change() {
        let mut session = ProfileSession::default();
        let profile_with_key = Profile {
            model: DEFAULT_MODEL.into(),
            api_key: Some("sk-proj-fixture".into()),
        };
        session.commit(profile_with_key, |_| Ok(())).unwrap();
        assert!(session
            .commit(Profile::default(), |_| Err("Falha ao salvar".into()))
            .is_err());
        let read = || panic!("O perfil da sessão já está disponível");
        assert!(session.load(read).unwrap().api_key.is_some());
        session.commit(Profile::default(), |_| Ok(())).unwrap();
        assert!(session.load(read).unwrap().api_key.is_none());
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
