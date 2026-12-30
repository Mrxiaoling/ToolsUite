use serde::ser::SerializeStruct;
use serde::{Serialize, Serializer};
use thiserror::Error;

#[derive(Debug, Error)]
pub enum AppError {
    #[error("Probe error: {0}")]
    Probe(String),

    #[error("RTT error: {0}")]
    Rtt(String),

    #[error("I/O error: {0}")]
    Io(String),

    #[error("ELF error: {0}")]
    Elf(String),

    #[error("Session not found: {0}")]
    SessionNotFound(String),

    #[error("Invalid configuration: {0}")]
    InvalidConfig(String),

    #[error("Recording error: {0}")]
    Recording(String),

    #[error("Serialization error: {0}")]
    Serialization(String),

    #[error("Binary format error: {0}")]
    BinFormat(String),

    #[error("Serial error: {0}")]
    Serial(String),
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            AppError::Probe(_) => "probe",
            AppError::Rtt(_) => "rtt",
            AppError::Io(_) => "io",
            AppError::Elf(_) => "elf",
            AppError::SessionNotFound(_) => "session_not_found",
            AppError::InvalidConfig(_) => "invalid_config",
            AppError::Recording(_) => "recording",
            AppError::Serialization(_) => "serialization",
            AppError::BinFormat(_) => "bin_format",
            AppError::Serial(_) => "serial",
        }
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        let mut state = serializer.serialize_struct("AppError", 2)?;
        state.serialize_field("code", self.code())?;
        state.serialize_field("message", &self.to_string())?;
        state.end()
    }
}

impl From<std::io::Error> for AppError {
    fn from(err: std::io::Error) -> Self {
        AppError::Io(err.to_string())
    }
}

impl From<serde_json::Error> for AppError {
    fn from(err: serde_json::Error) -> Self {
        AppError::Serialization(err.to_string())
    }
}

pub type AppResult<T> = Result<T, AppError>;
