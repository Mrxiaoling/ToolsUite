use std::collections::HashMap;
use std::sync::Arc;

use tokio::sync::{mpsc, oneshot, RwLock};

use crate::core::error::{AppError, AppResult};
use crate::tools::rtt::transport::mock_backend::start_mock_session;
use crate::tools::rtt::transport::probe_rs_backend::{start_probe_rs_session, ProbeRsParams};
use crate::tools::rtt::transport::tcp_backend::start_tcp_session;
use crate::tools::rtt::transport::{EventSink, SessionCommand};
use crate::tools::rtt::types::{
    RecordingConfig, RecordingStatus, RttConnectResult, RttConnectionStatus, RttStreamEvent,
    RttTransportConfig,
};

struct RttSessionHandle {
    cmd_tx: mpsc::Sender<SessionCommand>,
}

impl RttSessionHandle {
    async fn send_down(&self, channel: usize, data: Vec<u8>) -> AppResult<()> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.cmd_tx
            .send(SessionCommand::SendDown {
                channel,
                data,
                reply: reply_tx,
            })
            .await
            .map_err(|_| AppError::Rtt("RTT session worker is no longer running".to_string()))?;
        reply_rx
            .await
            .map_err(|_| AppError::Rtt("RTT session worker dropped SendDown reply".to_string()))?
    }

    async fn start_recording(&self, config: RecordingConfig) -> AppResult<RecordingStatus> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.cmd_tx
            .send(SessionCommand::StartRecording {
                config,
                reply: reply_tx,
            })
            .await
            .map_err(|_| AppError::Rtt("RTT session worker is no longer running".to_string()))?;
        reply_rx
            .await
            .map_err(|_| AppError::Rtt("RTT session worker dropped StartRecording reply".to_string()))?
    }

    async fn stop_recording(&self) -> AppResult<RecordingStatus> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.cmd_tx
            .send(SessionCommand::StopRecording { reply: reply_tx })
            .await
            .map_err(|_| AppError::Rtt("RTT session worker is no longer running".to_string()))?;
        reply_rx
            .await
            .map_err(|_| AppError::Rtt("RTT session worker dropped StopRecording reply".to_string()))?
    }

    async fn disconnect(&self) {
        let (reply_tx, reply_rx) = oneshot::channel();
        if self
            .cmd_tx
            .send(SessionCommand::Disconnect { reply: reply_tx })
            .await
            .is_ok()
        {
            let _ = tokio::time::timeout(std::time::Duration::from_secs(3), reply_rx).await;
        }
    }
}

/// Manages concurrent RTT sessions keyed by `session_id`.
#[derive(Default)]
pub struct RttSessionManager {
    sessions: Arc<RwLock<HashMap<String, RttSessionHandle>>>,
}

impl RttSessionManager {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(RwLock::new(HashMap::new())),
        }
    }

    /// Connect (or reconnect) a session by `session_id`.
    /// Any existing active session with the same ID is cleanly stopped first.
    pub async fn connect(
        &self,
        session_id: String,
        config: RttTransportConfig,
        auto_record: Option<RecordingConfig>,
        sink: EventSink,
    ) -> AppResult<RttConnectResult> {
        if session_id.trim().is_empty() {
            return Err(AppError::InvalidConfig(
                "session_id must not be empty".to_string(),
            ));
        }

        // Cleanly stop any previous handle under the same session_id
        if let Some(previous) = self.sessions.write().await.remove(&session_id) {
            previous.disconnect().await;
        }

        sink(RttStreamEvent::StatusChanged {
            session_id: session_id.clone(),
            status: RttConnectionStatus::Connecting,
            message: None,
        });

        let handle_res = match config {
            RttTransportConfig::ProbeRs {
                probe_selector,
                chip,
                protocol,
                speed_khz,
                attach_under_reset,
                scan_mode,
            } => {
                let params = ProbeRsParams {
                    probe_selector,
                    chip,
                    protocol,
                    speed_khz,
                    attach_under_reset,
                    scan_mode,
                };
                start_probe_rs_session(session_id.clone(), params, Arc::clone(&sink)).await
            }
            RttTransportConfig::Tcp {
                host,
                port,
                auto_reconnect,
            } => {
                start_tcp_session(
                    session_id.clone(),
                    host,
                    port,
                    auto_reconnect,
                    Arc::clone(&sink),
                )
                .await
            }
            RttTransportConfig::Mock {
                interval_ms,
                burst_lines,
                with_ansi,
            } => {
                start_mock_session(
                    session_id.clone(),
                    interval_ms,
                    burst_lines,
                    with_ansi,
                    Arc::clone(&sink),
                )
                .await
            }
        };

        let transport = match handle_res {
            Ok(t) => t,
            Err(err) => {
                sink(RttStreamEvent::Error {
                    session_id: session_id.clone(),
                    code: err.code().to_string(),
                    message: err.to_string(),
                });
                sink(RttStreamEvent::StatusChanged {
                    session_id,
                    status: RttConnectionStatus::Error,
                    message: Some(err.to_string()),
                });
                return Err(err);
            }
        };

        let connect_result = transport.connect_result;
        let session_handle = RttSessionHandle {
            cmd_tx: transport.cmd_tx,
        };

        sink(RttStreamEvent::Connected(connect_result.clone()));
        sink(RttStreamEvent::StatusChanged {
            session_id: session_id.clone(),
            status: RttConnectionStatus::Connected,
            message: None,
        });

        // Start auto-recording immediately if requested
        if let Some(rec_cfg) = auto_record {
            if let Err(err) = session_handle.start_recording(rec_cfg).await {
                sink(RttStreamEvent::Error {
                    session_id: session_id.clone(),
                    code: err.code().to_string(),
                    message: format!("Auto-record failed to start: {err}"),
                });
            }
        }

        // If another call raced to insert under the same ID while we were connecting,
        // stop the stale one cleanly before replacing.
        let replaced = self
            .sessions
            .write()
            .await
            .insert(session_id, session_handle);
        if let Some(old) = replaced {
            old.disconnect().await;
        }

        Ok(connect_result)
    }

    pub async fn disconnect(&self, session_id: &str) -> AppResult<()> {
        let removed = self.sessions.write().await.remove(session_id);
        if let Some(handle) = removed {
            handle.disconnect().await;
        }
        Ok(())
    }

    pub async fn disconnect_all(&self) {
        let handles: Vec<RttSessionHandle> = {
            let mut guard = self.sessions.write().await;
            guard.drain().map(|(_, h)| h).collect()
        };
        for handle in handles {
            handle.disconnect().await;
        }
    }

    pub async fn send_down(&self, session_id: &str, channel: usize, data: Vec<u8>) -> AppResult<()> {
        let cmd_tx = self.get_cmd_tx(session_id).await?;
        RttSessionHandle { cmd_tx }.send_down(channel, data).await
    }

    pub async fn start_recording(
        &self,
        session_id: &str,
        config: RecordingConfig,
    ) -> AppResult<RecordingStatus> {
        let cmd_tx = self.get_cmd_tx(session_id).await?;
        RttSessionHandle { cmd_tx }.start_recording(config).await
    }

    pub async fn stop_recording(&self, session_id: &str) -> AppResult<RecordingStatus> {
        let cmd_tx = self.get_cmd_tx(session_id).await?;
        RttSessionHandle { cmd_tx }.stop_recording().await
    }

    pub async fn active_session_count(&self) -> usize {
        self.sessions.read().await.len()
    }

    async fn get_cmd_tx(&self, session_id: &str) -> AppResult<mpsc::Sender<SessionCommand>> {
        self.sessions
            .read()
            .await
            .get(session_id)
            .map(|h| h.cmd_tx.clone())
            .ok_or_else(|| AppError::SessionNotFound(session_id.to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    fn collect_sink() -> (EventSink, Arc<Mutex<Vec<RttStreamEvent>>>) {
        let events = Arc::new(Mutex::new(Vec::new()));
        let clone = Arc::clone(&events);
        let sink: EventSink = Arc::new(move |ev| {
            clone.lock().unwrap().push(ev);
        });
        (sink, events)
    }

    #[tokio::test]
    async fn multi_session_isolation_and_reconnect() {
        let manager = RttSessionManager::new();
        let (sink_a, events_a) = collect_sink();
        let (sink_b, events_b) = collect_sink();

        let cfg = RttTransportConfig::Mock {
            interval_ms: 500,
            burst_lines: 0,
            with_ansi: false,
        };

        manager
            .connect("sess-a".to_string(), cfg.clone(), None, sink_a)
            .await
            .unwrap();
        manager
            .connect("sess-b".to_string(), cfg.clone(), None, sink_b)
            .await
            .unwrap();
        assert_eq!(manager.active_session_count().await, 2);

        manager
            .send_down("sess-a", 0, b"echo only_a\n".to_vec())
            .await
            .unwrap();
        manager
            .send_down("sess-b", 0, b"echo only_b\n".to_vec())
            .await
            .unwrap();

        tokio::time::sleep(std::time::Duration::from_millis(40)).await;

        let text_a: String = events_a
            .lock()
            .unwrap()
            .iter()
            .filter_map(|e| match e {
                RttStreamEvent::DataBatch { session_id, chunks } => {
                    assert_eq!(session_id, "sess-a");
                    Some(chunks.iter().map(|c| c.text.as_str()).collect::<String>())
                }
                _ => None,
            })
            .collect();
        let text_b: String = events_b
            .lock()
            .unwrap()
            .iter()
            .filter_map(|e| match e {
                RttStreamEvent::DataBatch { session_id, chunks } => {
                    assert_eq!(session_id, "sess-b");
                    Some(chunks.iter().map(|c| c.text.as_str()).collect::<String>())
                }
                _ => None,
            })
            .collect();

        assert!(text_a.contains("[ECHO] only_a"));
        assert!(!text_a.contains("only_b"));
        assert!(text_b.contains("[ECHO] only_b"));
        assert!(!text_b.contains("only_a"));

        // Reconnect sess-a cleanly replaces old session without affecting sess-b
        let (sink_a2, _events_a2) = collect_sink();
        manager
            .connect("sess-a".to_string(), cfg, None, sink_a2)
            .await
            .unwrap();
        assert_eq!(manager.active_session_count().await, 2);

        manager.disconnect("sess-a").await.unwrap();
        assert_eq!(manager.active_session_count().await, 1);

        // Sending to disconnected session returns SessionNotFound
        let err = manager
            .send_down("sess-a", 0, b"help\n".to_vec())
            .await
            .unwrap_err();
        assert!(matches!(err, AppError::SessionNotFound(_)));

        manager.disconnect_all().await;
        assert_eq!(manager.active_session_count().await, 0);
    }
}
