use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use tokio::sync::{broadcast, mpsc, oneshot, Mutex, RwLock};

use crate::core::error::{AppError, AppResult};
use crate::tools::serial::file_send;
use crate::tools::serial::modbus_master;
use crate::tools::serial::transport::mock_backend::start_mock_session;
use crate::tools::serial::transport::tcp_client_backend::start_tcp_client_session;
use crate::tools::serial::transport::tcp_server_backend::start_tcp_server_session;
use crate::tools::serial::transport::uart_backend::{start_uart_session, UartParams};
use crate::tools::serial::transport::udp_backend::start_udp_session;
use crate::tools::serial::transport::{SerialEventSink, SerialSessionCommand, RX_TAP_CAPACITY};
use crate::tools::serial::types::{
    FileSendRequest, FrameParserConfig, ModbusRequest, ModbusTransactionResult, ModbusTxnStatus,
    SerialConnectResult, SerialConnectionStatus, SerialRecordingConfig, SerialRecordingStatus,
    SerialStreamEvent, SerialTransportConfig,
};

struct SerialSessionHandle {
    cmd_tx: mpsc::Sender<SerialSessionCommand>,
    rx_tap: broadcast::Sender<Vec<u8>>,
    sink: SerialEventSink,
    file_send_cancel: Arc<Mutex<Option<Arc<AtomicBool>>>>,
    finished: Mutex<Option<oneshot::Receiver<()>>>,
}

impl SerialSessionHandle {
    async fn send(&self, data: Vec<u8>, target_client_id: Option<String>) -> AppResult<()> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.cmd_tx
            .send(SerialSessionCommand::Send {
                data,
                target_client_id,
                reply: reply_tx,
            })
            .await
            .map_err(|_| AppError::Serial("Serial session worker is no longer running".to_string()))?;
        reply_rx
            .await
            .map_err(|_| AppError::Serial("Serial session worker dropped Send reply".to_string()))?
    }

    async fn set_signals(&self, dtr: bool, rts: bool) -> AppResult<()> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.cmd_tx
            .send(SerialSessionCommand::SetSignals {
                dtr,
                rts,
                reply: reply_tx,
            })
            .await
            .map_err(|_| AppError::Serial("Serial session worker is no longer running".to_string()))?;
        reply_rx
            .await
            .map_err(|_| AppError::Serial("Serial session worker dropped SetSignals reply".to_string()))?
    }

    async fn update_parser(&self, parser_config: FrameParserConfig) -> AppResult<()> {
        self.cmd_tx
            .send(SerialSessionCommand::UpdateParser(parser_config))
            .await
            .map_err(|_| AppError::Serial("Serial session worker is no longer running".to_string()))
    }

    async fn disconnect_tcp_client(&self, client_id: String) -> AppResult<()> {
        self.cmd_tx
            .send(SerialSessionCommand::DisconnectClient { client_id })
            .await
            .map_err(|_| AppError::Serial("Serial session worker is no longer running".to_string()))
    }

    async fn start_recording(&self, config: SerialRecordingConfig) -> AppResult<SerialRecordingStatus> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.cmd_tx
            .send(SerialSessionCommand::StartRecording {
                config,
                reply: reply_tx,
            })
            .await
            .map_err(|_| AppError::Serial("Serial session worker is no longer running".to_string()))?;
        reply_rx
            .await
            .map_err(|_| AppError::Serial("Serial session worker dropped StartRecording reply".to_string()))?
    }

    async fn stop_recording(&self) -> AppResult<SerialRecordingStatus> {
        let (reply_tx, reply_rx) = oneshot::channel();
        self.cmd_tx
            .send(SerialSessionCommand::StopRecording { reply: reply_tx })
            .await
            .map_err(|_| AppError::Serial("Serial session worker is no longer running".to_string()))?;
        reply_rx
            .await
            .map_err(|_| AppError::Serial("Serial session worker dropped StopRecording reply".to_string()))?
    }

    async fn stop(&self) {
        if let Some(cancel) = self.file_send_cancel.lock().await.take() {
            cancel.store(true, Ordering::Relaxed);
        }
        let _ = self.cmd_tx.send(SerialSessionCommand::Stop).await;
        let rx = self.finished.lock().await.take();
        if let Some(done) = rx {
            let _ = tokio::time::timeout(Duration::from_secs(3), done).await;
        }
    }
}

/// Manages concurrent Serial/TCP/Mock sessions keyed by `session_id`.
#[derive(Default)]
pub struct SerialSessionManager {
    sessions: Arc<RwLock<HashMap<String, Arc<SerialSessionHandle>>>>,
}

impl SerialSessionManager {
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
        config: SerialTransportConfig,
        parser_config: FrameParserConfig,
        auto_record: Option<SerialRecordingConfig>,
        sink: SerialEventSink,
    ) -> AppResult<SerialConnectResult> {
        if session_id.trim().is_empty() {
            return Err(AppError::InvalidConfig(
                "session_id must not be empty".to_string(),
            ));
        }

        if let Some(previous) = self.sessions.write().await.remove(&session_id) {
            previous.stop().await;
        }

        sink.emit(SerialStreamEvent::StatusChanged {
            session_id: session_id.clone(),
            status: SerialConnectionStatus::Connecting,
            message: None,
        });

        let (rx_tap, _) = broadcast::channel::<Vec<u8>>(RX_TAP_CAPACITY);

        let handle_res = match config {
            SerialTransportConfig::Uart {
                port_name,
                baud_rate,
                data_bits,
                parity,
                stop_bits,
                flow_control,
                dtr,
                rts,
            } => {
                start_uart_session(
                    session_id.clone(),
                    UartParams {
                        port_name,
                        baud_rate,
                        data_bits,
                        parity,
                        stop_bits,
                        flow_control,
                        dtr,
                        rts,
                    },
                    parser_config,
                    sink.clone(),
                    rx_tap.clone(),
                )
                .await
            }
            SerialTransportConfig::TcpClient {
                host,
                port,
                auto_reconnect,
            } => {
                start_tcp_client_session(
                    session_id.clone(),
                    host,
                    port,
                    auto_reconnect,
                    parser_config,
                    sink.clone(),
                    rx_tap.clone(),
                )
                .await
            }
            SerialTransportConfig::TcpServer { bind_host, port } => {
                start_tcp_server_session(
                    session_id.clone(),
                    bind_host,
                    port,
                    parser_config,
                    sink.clone(),
                    rx_tap.clone(),
                )
                .await
            }
            SerialTransportConfig::Udp {
                bind_host,
                bind_port,
                remote_host,
                remote_port,
            } => {
                start_udp_session(
                    session_id.clone(),
                    bind_host,
                    bind_port,
                    remote_host,
                    remote_port,
                    parser_config,
                    sink.clone(),
                    rx_tap.clone(),
                )
                .await
            }
            SerialTransportConfig::Mock {
                profile,
                interval_ms,
            } => {
                start_mock_session(
                    session_id.clone(),
                    profile,
                    interval_ms,
                    parser_config,
                    sink.clone(),
                    rx_tap.clone(),
                )
                .await
            }
        };

        let transport = match handle_res {
            Ok(t) => t,
            Err(err) => {
                sink.emit(SerialStreamEvent::Error {
                    session_id: session_id.clone(),
                    code: err.code().to_string(),
                    message: err.to_string(),
                });
                sink.emit(SerialStreamEvent::StatusChanged {
                    session_id,
                    status: SerialConnectionStatus::Error,
                    message: Some(err.to_string()),
                });
                return Err(err);
            }
        };

        let connect_result = transport.connect_result;
        let session_handle = Arc::new(SerialSessionHandle {
            cmd_tx: transport.cmd_tx,
            rx_tap,
            sink: sink.clone(),
            file_send_cancel: Arc::new(Mutex::new(None)),
            finished: Mutex::new(transport.finished),
        });

        let ready_status = if connect_result.is_server {
            SerialConnectionStatus::Listening
        } else {
            SerialConnectionStatus::Connected
        };

        sink.emit(SerialStreamEvent::Connected(connect_result.clone()));
        sink.emit(SerialStreamEvent::StatusChanged {
            session_id: session_id.clone(),
            status: ready_status,
            message: None,
        });

        if let Some(rec_cfg) = auto_record {
            if let Err(err) = session_handle.start_recording(rec_cfg).await {
                sink.emit(SerialStreamEvent::Error {
                    session_id: session_id.clone(),
                    code: err.code().to_string(),
                    message: format!("Auto-record failed to start: {err}"),
                });
            }
        }

        let replaced = self
            .sessions
            .write()
            .await
            .insert(session_id, session_handle);
        if let Some(old) = replaced {
            old.stop().await;
        }

        Ok(connect_result)
    }

    pub async fn disconnect(&self, session_id: &str) -> AppResult<()> {
        let removed = self.sessions.write().await.remove(session_id);
        if let Some(handle) = removed {
            handle.stop().await;
        }
        Ok(())
    }

    pub async fn disconnect_all(&self) {
        let handles: Vec<Arc<SerialSessionHandle>> = {
            let mut guard = self.sessions.write().await;
            guard.drain().map(|(_, h)| h).collect()
        };
        for handle in handles {
            handle.stop().await;
        }
    }

    pub async fn send(
        &self,
        session_id: &str,
        data: Vec<u8>,
        target_client_id: Option<String>,
    ) -> AppResult<()> {
        self.get_handle(session_id)
            .await?
            .send(data, target_client_id)
            .await
    }

    pub async fn set_signals(&self, session_id: &str, dtr: bool, rts: bool) -> AppResult<()> {
        self.get_handle(session_id)
            .await?
            .set_signals(dtr, rts)
            .await
    }

    pub async fn update_parser(
        &self,
        session_id: &str,
        parser_config: FrameParserConfig,
    ) -> AppResult<()> {
        self.get_handle(session_id)
            .await?
            .update_parser(parser_config)
            .await
    }

    pub async fn disconnect_tcp_client(&self, session_id: &str, client_id: String) -> AppResult<()> {
        self.get_handle(session_id)
            .await?
            .disconnect_tcp_client(client_id)
            .await
    }

    pub async fn start_recording(
        &self,
        session_id: &str,
        config: SerialRecordingConfig,
    ) -> AppResult<SerialRecordingStatus> {
        self.get_handle(session_id)
            .await?
            .start_recording(config)
            .await
    }

    pub async fn stop_recording(&self, session_id: &str) -> AppResult<SerialRecordingStatus> {
        self.get_handle(session_id).await?.stop_recording().await
    }

    pub async fn subscribe_rx(&self, session_id: &str) -> AppResult<broadcast::Receiver<Vec<u8>>> {
        Ok(self.get_handle(session_id).await?.rx_tap.subscribe())
    }

    pub async fn start_file_send(&self, request: FileSendRequest) -> AppResult<()> {
        let handle = self.get_handle(&request.session_id).await?;
        let mut active = handle.file_send_cancel.lock().await;
        if active.is_some() {
            return Err(AppError::InvalidConfig(
                "A file transfer is already running on this session".to_string(),
            ));
        }

        let cancel_flag = Arc::new(AtomicBool::new(false));
        let cancel_slot = Arc::clone(&handle.file_send_cancel);
        let cancel_ptr = Arc::clone(&cancel_flag);
        let cleanup = move || {
            if let Ok(mut guard) = cancel_slot.try_lock() {
                if guard
                    .as_ref()
                    .is_some_and(|existing| Arc::ptr_eq(existing, &cancel_ptr))
                {
                    *guard = None;
                }
            } else {
                let slot = Arc::clone(&cancel_slot);
                tokio::spawn(async move {
                    let mut guard = slot.lock().await;
                    if guard
                        .as_ref()
                        .is_some_and(|existing| Arc::ptr_eq(existing, &cancel_ptr))
                    {
                        *guard = None;
                    }
                });
            }
        };

        file_send::spawn_file_send(
            request,
            handle.cmd_tx.clone(),
            handle.sink.clone(),
            Arc::clone(&cancel_flag),
            cleanup,
        )?;
        *active = Some(cancel_flag);
        Ok(())
    }

    pub async fn stop_file_send(&self, session_id: &str) -> AppResult<()> {
        let handle = self.get_handle(session_id).await?;
        if let Some(cancel) = handle.file_send_cancel.lock().await.take() {
            cancel.store(true, Ordering::Relaxed);
        }
        Ok(())
    }

    pub async fn modbus_transact(
        &self,
        session_id: &str,
        request: ModbusRequest,
        target_client_id: Option<String>,
    ) -> AppResult<ModbusTransactionResult> {
        let handle = self.get_handle(session_id).await?;
        let (tx_bytes, tx_tid, _summary) = modbus_master::build_modbus_request(&request)?;
        let tx_hex = tx_bytes
            .iter()
            .map(|b| format!("{b:02X}"))
            .collect::<Vec<_>>()
            .join(" ");

        // Subscribe BEFORE sending TX to avoid missing fast responses.
        let mut rx_rx = handle.rx_tap.subscribe();
        let started_at = Instant::now();
        handle.send(tx_bytes, target_client_id).await?;

        let timeout = Duration::from_millis(request.timeout_ms.clamp(50, 30_000));
        let deadline = started_at + timeout;
        let mut rx_buf: Vec<u8> = Vec::with_capacity(256);

        loop {
            let now = Instant::now();
            if now >= deadline {
                let rx_hex = rx_buf
                    .iter()
                    .map(|b| format!("{b:02X}"))
                    .collect::<Vec<_>>()
                    .join(" ");
                return Ok(ModbusTransactionResult {
                    status: ModbusTxnStatus::Timeout,
                    protocol: request.protocol,
                    unit_id: request.unit_id,
                    function_code: request.function_code,
                    transaction_id: tx_tid,
                    tx_hex,
                    rx_hex,
                    latency_ms: started_at.elapsed().as_millis() as u64,
                    exception_code: None,
                    exception_name: None,
                    coils: None,
                    registers: None,
                    detail: format!(
                        "Timed out after {}ms waiting for Modbus response",
                        timeout.as_millis()
                    ),
                });
            }

            let wait_res = tokio::time::timeout(deadline.duration_since(now), rx_rx.recv()).await;
            match wait_res {
                Ok(Ok(chunk)) => {
                    rx_buf.extend_from_slice(&chunk);
                    if let Some(expected_len) =
                        modbus_master::expected_modbus_response_len(&request, &rx_buf)
                    {
                        if rx_buf.len() >= expected_len {
                            let latency_ms = started_at.elapsed().as_millis() as u64;
                            return Ok(modbus_master::parse_modbus_response(
                                &request,
                                &tx_hex,
                                tx_tid,
                                &rx_buf[..expected_len],
                                latency_ms,
                            ));
                        }
                    }
                }
                Ok(Err(broadcast::error::RecvError::Lagged(_))) => continue,
                Ok(Err(broadcast::error::RecvError::Closed)) => {
                    return Ok(ModbusTransactionResult {
                        status: ModbusTxnStatus::Error,
                        protocol: request.protocol,
                        unit_id: request.unit_id,
                        function_code: request.function_code,
                        transaction_id: tx_tid,
                        tx_hex,
                        rx_hex: String::new(),
                        latency_ms: started_at.elapsed().as_millis() as u64,
                        exception_code: None,
                        exception_name: None,
                        coils: None,
                        registers: None,
                        detail: "Serial RX stream closed during Modbus transaction".to_string(),
                    });
                }
                Err(_) => continue,
            }
        }
    }

    pub async fn active_session_count(&self) -> usize {
        self.sessions.read().await.len()
    }

    async fn get_handle(&self, session_id: &str) -> AppResult<Arc<SerialSessionHandle>> {
        self.sessions
            .read()
            .await
            .get(session_id)
            .cloned()
            .ok_or_else(|| AppError::SessionNotFound(session_id.to_string()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex as StdMutex;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;

    use crate::tools::serial::types::{
        FrameChecksumMode, FrameProtocolMode, FramingConfig, MockSerialProfile,
        SerialFrameDirection, TcpPeerInfo,
    };

    fn default_parser() -> FrameParserConfig {
        FrameParserConfig {
            framing: FramingConfig::IdleTimeout {
                timeout_ms: 20,
                max_frame_bytes: 4096,
            },
            checksum_mode: FrameChecksumMode::None,
            protocol_mode: FrameProtocolMode::None,
            template: None,
            checksum_skip_bytes: 0,
        }
    }

    fn collect_sink() -> (SerialEventSink, Arc<StdMutex<Vec<SerialStreamEvent>>>) {
        let events = Arc::new(StdMutex::new(Vec::new()));
        let clone = Arc::clone(&events);
        let sink = SerialEventSink::from_fn(move |ev| {
            clone.lock().unwrap().push(ev);
        });
        (sink, events)
    }

    #[tokio::test]
    async fn session_manager_multi_session_isolation_and_disconnect() {
        let manager = SerialSessionManager::new();
        let (sink_a, events_a) = collect_sink();
        let (sink_b, events_b) = collect_sink();

        let cfg = SerialTransportConfig::Mock {
            profile: MockSerialProfile::AtDevice,
            interval_ms: 5000,
        };

        manager
            .connect("ser-a".to_string(), cfg.clone(), default_parser(), None, sink_a)
            .await
            .unwrap();
        manager
            .connect("ser-b".to_string(), cfg.clone(), default_parser(), None, sink_b)
            .await
            .unwrap();
        assert_eq!(manager.active_session_count().await, 2);

        manager
            .send("ser-a", b"PING\r\n".to_vec(), None)
            .await
            .unwrap();
        manager
            .send("ser-b", b"AT+VER\r\n".to_vec(), None)
            .await
            .unwrap();

        tokio::time::sleep(Duration::from_millis(50)).await;

        let text_a: String = events_a
            .lock()
            .unwrap()
            .iter()
            .flat_map(|ev| match ev {
                SerialStreamEvent::FrameBatch { frames, .. } => frames
                    .iter()
                    .filter(|f| matches!(f.direction, SerialFrameDirection::Rx))
                    .map(|f| f.text.clone())
                    .collect::<Vec<_>>(),
                _ => Vec::new(),
            })
            .collect();
        let text_b: String = events_b
            .lock()
            .unwrap()
            .iter()
            .flat_map(|ev| match ev {
                SerialStreamEvent::FrameBatch { frames, .. } => frames
                    .iter()
                    .filter(|f| matches!(f.direction, SerialFrameDirection::Rx))
                    .map(|f| f.text.clone())
                    .collect::<Vec<_>>(),
                _ => Vec::new(),
            })
            .collect();

        assert!(text_a.contains("PONG"));
        assert!(!text_a.contains("+VER:1.2.0"));
        assert!(text_b.contains("+VER:1.2.0"));
        assert!(!text_b.contains("PONG"));

        // Reconnect replaces old session cleanly
        let (sink_a2, _) = collect_sink();
        manager
            .connect("ser-a".to_string(), cfg, default_parser(), None, sink_a2)
            .await
            .unwrap();
        assert_eq!(manager.active_session_count().await, 2);

        manager.disconnect("ser-a").await.unwrap();
        assert_eq!(manager.active_session_count().await, 1);

        let err = manager
            .send("ser-a", b"AT\r\n".to_vec(), None)
            .await
            .unwrap_err();
        assert!(matches!(err, AppError::SessionNotFound(_)));

        manager.disconnect_all().await;
        assert_eq!(manager.active_session_count().await, 0);
    }

    #[tokio::test]
    async fn tcp_server_and_client_loopback_and_kick() {
        let manager = SerialSessionManager::new();
        let (srv_sink, srv_events) = collect_sink();
        let (cli_sink, cli_events) = collect_sink();

        let srv_res = manager
            .connect(
                "srv-1".to_string(),
                SerialTransportConfig::TcpServer {
                    bind_host: "127.0.0.1".to_string(),
                    port: 0,
                },
                default_parser(),
                None,
                srv_sink,
            )
            .await
            .unwrap();
        assert!(srv_res.is_server);

        let port: u16 = srv_res
            .target_label
            .rsplit(':')
            .next()
            .unwrap()
            .parse()
            .unwrap();

        // Connect TCP client session managed by SerialSessionManager
        manager
            .connect(
                "cli-1".to_string(),
                SerialTransportConfig::TcpClient {
                    host: "127.0.0.1".to_string(),
                    port,
                    auto_reconnect: false,
                },
                default_parser(),
                None,
                cli_sink,
            )
            .await
            .unwrap();

        // Also connect a raw peer to verify targeted routing & kick
        let mut raw_peer = TcpStream::connect(("127.0.0.1", port)).await.unwrap();
        tokio::time::sleep(Duration::from_millis(80)).await;

        let clients: Vec<TcpPeerInfo> = srv_events
            .lock()
            .unwrap()
            .iter()
            .filter_map(|ev| match ev {
                SerialStreamEvent::ClientListChanged { clients, .. } => Some(clients.clone()),
                _ => None,
            })
            .last()
            .unwrap_or_default();
        assert_eq!(clients.len(), 2, "expected 2 connected clients");

        // Client -> Server
        manager
            .send("cli-1", b"HELLO_FROM_CLIENT".to_vec(), None)
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(80)).await;

        let srv_rx: Vec<_> = srv_events
            .lock()
            .unwrap()
            .iter()
            .flat_map(|ev| match ev {
                SerialStreamEvent::FrameBatch { frames, .. } => frames
                    .iter()
                    .filter(|f| matches!(f.direction, SerialFrameDirection::Rx))
                    .cloned()
                    .collect::<Vec<_>>(),
                _ => Vec::new(),
            })
            .collect();
        assert!(
            srv_rx.iter().any(|f| f.text.contains("HELLO_FROM_CLIENT") && f.client_id.is_some()),
            "server did not receive tagged frame from client"
        );
        let cli_peer_id = srv_rx
            .iter()
            .find(|f| f.text.contains("HELLO_FROM_CLIENT"))
            .and_then(|f| f.client_id.clone())
            .unwrap();

        // Server -> specific client (cli-1)
        manager
            .send("srv-1", b"DIRECT_REPLY".to_vec(), Some(cli_peer_id.clone()))
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(80)).await;

        let cli_rx_text: String = cli_events
            .lock()
            .unwrap()
            .iter()
            .flat_map(|ev| match ev {
                SerialStreamEvent::FrameBatch { frames, .. } => frames
                    .iter()
                    .filter(|f| matches!(f.direction, SerialFrameDirection::Rx))
                    .map(|f| f.text.clone())
                    .collect::<Vec<_>>(),
                _ => Vec::new(),
            })
            .collect();
        assert!(cli_rx_text.contains("DIRECT_REPLY"), "client missed direct reply: {cli_rx_text}");

        // Server -> raw_peer broadcast check + kick cli-1
        manager
            .disconnect_tcp_client("srv-1", cli_peer_id)
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_millis(80)).await;

        let clients_after: Vec<TcpPeerInfo> = srv_events
            .lock()
            .unwrap()
            .iter()
            .filter_map(|ev| match ev {
                SerialStreamEvent::ClientListChanged { clients, .. } => Some(clients.clone()),
                _ => None,
            })
            .last()
            .unwrap_or_default();
        assert_eq!(clients_after.len(), 1, "expected 1 remaining client after kick");

        // Remaining raw peer still receives broadcast
        manager
            .send("srv-1", b"BROADCAST_OK".to_vec(), None)
            .await
            .unwrap();
        let mut recv_buf = [0u8; 64];
        let n = tokio::time::timeout(Duration::from_secs(2), raw_peer.read(&mut recv_buf))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(&recv_buf[..n], b"BROADCAST_OK");

        let _ = raw_peer.shutdown().await;
        manager.disconnect_all().await;
    }

    #[tokio::test]
    async fn modbus_transact_roundtrip_and_timeout() {
        use crate::tools::serial::types::ModbusProtocol;

        let manager = SerialSessionManager::new();
        let (sink, _) = collect_sink();
        manager
            .connect(
                "mb-mock".to_string(),
                SerialTransportConfig::Mock {
                    profile: MockSerialProfile::ModbusSlave,
                    interval_ms: 60_000,
                },
                default_parser(),
                None,
                sink,
            )
            .await
            .unwrap();

        let req = ModbusRequest {
            protocol: ModbusProtocol::Rtu,
            unit_id: 1,
            function_code: 0x03,
            address: 0,
            quantity: 3,
            values: vec![],
            coils: vec![],
            timeout_ms: 500,
            transaction_id: None,
        };
        let res = manager.modbus_transact("mb-mock", req, None).await.unwrap();
        assert_eq!(res.status, ModbusTxnStatus::Ok);
        assert_eq!(res.registers.unwrap().len(), 3);

        // Unhandled FC (0x01 on mock slave doesn't reply -> clean Timeout)
        let timeout_req = ModbusRequest {
            protocol: ModbusProtocol::Rtu,
            unit_id: 1,
            function_code: 0x01,
            address: 0,
            quantity: 1,
            values: vec![],
            coils: vec![],
            timeout_ms: 120,
            transaction_id: None,
        };
        let t_res = manager
            .modbus_transact("mb-mock", timeout_req, None)
            .await
            .unwrap();
        assert_eq!(t_res.status, ModbusTxnStatus::Timeout);

        manager.disconnect_all().await;
    }
}
