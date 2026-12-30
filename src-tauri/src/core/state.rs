use std::sync::Arc;

use crate::core::storage::StorageService;
use crate::tools::rtt::session::RttSessionManager;

pub struct AppState {
    pub storage: StorageService,
    pub rtt_manager: Arc<RttSessionManager>,
}

impl AppState {
    pub fn new(storage: StorageService, rtt_manager: Arc<RttSessionManager>) -> Self {
        Self {
            storage,
            rtt_manager,
        }
    }
}
