use std::sync::Arc;

use crate::core::storage::StorageService;
use crate::tools::rtt::session::RttSessionManager;
use crate::tools::serial::session::SerialSessionManager;

pub struct AppState {
    pub storage: StorageService,
    pub rtt_manager: Arc<RttSessionManager>,
    pub serial_manager: Arc<SerialSessionManager>,
}

impl AppState {
    pub fn new(
        storage: StorageService,
        rtt_manager: Arc<RttSessionManager>,
        serial_manager: Arc<SerialSessionManager>,
    ) -> Self {
        Self {
            storage,
            rtt_manager,
            serial_manager,
        }
    }
}
