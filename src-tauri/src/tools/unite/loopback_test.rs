use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::io::{ErrorKind, Read, Write};
use std::net::{Shutdown, TcpStream, ToSocketAddrs};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub const LOOPBACK_EVENT: &str = "tu-loopback-event";

/// 1 ms read timeout keeps blocking reads from starving outgoing writes.
const READ_TIMEOUT: Duration = Duration::from_millis(1);
const READ_BUFFER_BYTES: usize = 4096;
/// Drain at most 32 KiB per read invocation so the manager lock stays responsive.
const READ_MAX_ROUNDS: usize = 8;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(3);

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialPortInfo {
    pub name: String,
    pub port_type: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoopbackEvent {
    pub event_type: String,
    pub data: Option<Vec<u8>>,
    pub error: Option<String>,
    pub bytes_written: Option<usize>,
    pub bytes_read: Option<usize>,
}

enum TransportState {
    Disconnected,
    Serial {
        port: Box<dyn serialport::SerialPort>,
    },
    Tcp {
        stream: TcpStream,
    },
}

struct LoopbackManager {
    state: TransportState,
}

impl LoopbackManager {
    fn new() -> Self {
        Self {
            state: TransportState::Disconnected,
        }
    }

    fn is_connected(&self) -> bool {
        matches!(
            self.state,
            TransportState::Serial { .. } | TransportState::Tcp { .. }
        )
    }

    fn disconnect(&mut self) {
        if let TransportState::Tcp { stream } = &self.state {
            let _ = stream.shutdown(Shutdown::Both);
        }
        self.state = TransportState::Disconnected;
    }
}

static MANAGER: Lazy<Mutex<LoopbackManager>> = Lazy::new(|| Mutex::new(LoopbackManager::new()));

fn lock_manager() -> Result<std::sync::MutexGuard<'static, LoopbackManager>, String> {
    MANAGER.lock().map_err(|e| format!("Lock error: {}", e))
}

fn emit_event(app: &AppHandle, event_type: &str, error: Option<String>) {
    let _ = app.emit(
        LOOPBACK_EVENT,
        LoopbackEvent {
            event_type: event_type.to_string(),
            data: None,
            error,
            bytes_written: None,
            bytes_read: None,
        },
    );
}

enum ReadOutcome {
    Data(Vec<u8>),
    Closed(Vec<u8>),
}

enum ReadStep {
    Data(Vec<u8>),
    Empty,
    Closed,
}

/// Disconnects any active loopback serial/TCP transport (called on application exit).
pub fn shutdown_loopback() {
    let mut manager = match MANAGER.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    };
    manager.disconnect();
}

#[tauri::command]
pub async fn tu_loopback_list_ports() -> Result<Vec<SerialPortInfo>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        serialport::available_ports()
            .map(|ports| {
                ports
                    .into_iter()
                    .map(|p| SerialPortInfo {
                        name: p.port_name,
                        port_type: format!("{:?}", p.port_type),
                    })
                    .collect()
            })
            .map_err(|e| format!("Failed to list serial ports: {}", e))
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SerialOpenRequest {
    pub port_name: String,
    pub baud_rate: u32,
}

#[tauri::command]
pub async fn tu_loopback_serial_open(
    request: SerialOpenRequest,
    app: AppHandle,
) -> Result<(), String> {
    let port_name = request.port_name;
    let baud_rate = request.baud_rate;

    let result = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let mut manager = lock_manager()?;
        if manager.is_connected() {
            return Err("Transport is already connected. Disconnect first.".to_string());
        }

        let port = serialport::new(&port_name, baud_rate)
            .timeout(READ_TIMEOUT)
            .open()
            .map_err(|e| format!("Failed to open serial port: {}", e))?;

        manager.state = TransportState::Serial { port };
        Ok(())
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?;

    if result.is_ok() {
        emit_event(&app, "connected", None);
    }
    result
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TcpConnectRequest {
    pub host: String,
    pub port: u16,
}

#[tauri::command]
pub async fn tu_loopback_tcp_connect(
    request: TcpConnectRequest,
    app: AppHandle,
) -> Result<(), String> {
    let host = request.host;
    let port = request.port;

    let result = tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
        let mut manager = lock_manager()?;
        if manager.is_connected() {
            return Err("Transport is already connected. Disconnect first.".to_string());
        }

        let address = format!("{}:{}", host, port);
        let socket = address
            .to_socket_addrs()
            .map_err(|e| format!("Failed to resolve {}: {}", address, e))?
            .next()
            .ok_or_else(|| format!("Failed to resolve {}", address))?;
        let stream = TcpStream::connect_timeout(&socket, CONNECT_TIMEOUT)
            .map_err(|e| format!("Failed to connect TCP: {}", e))?;
        stream
            .set_read_timeout(Some(READ_TIMEOUT))
            .map_err(|e| format!("Failed to set read timeout: {}", e))?;

        manager.state = TransportState::Tcp { stream };
        Ok(())
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?;

    if result.is_ok() {
        emit_event(&app, "connected", None);
    }
    result
}

#[tauri::command]
pub fn tu_loopback_disconnect(app: AppHandle) -> Result<(), String> {
    let mut manager = lock_manager()?;
    manager.disconnect();
    drop(manager);
    emit_event(&app, "disconnected", None);
    Ok(())
}

#[tauri::command]
pub async fn tu_loopback_write(data: Vec<u8>) -> Result<usize, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<usize, String> {
        let mut manager = lock_manager()?;
        match &mut manager.state {
            TransportState::Serial { port } => {
                let written = port
                    .write(&data)
                    .map_err(|e| format!("Serial write error: {}", e))?;
                let _ = port.flush();
                Ok(written)
            }
            TransportState::Tcp { stream } => {
                let written = stream
                    .write(&data)
                    .map_err(|e| format!("TCP write error: {}", e))?;
                stream
                    .flush()
                    .map_err(|e| format!("TCP flush error: {}", e))?;
                Ok(written)
            }
            TransportState::Disconnected => Err("Not connected".to_string()),
        }
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))?
}

fn read_once(manager: &mut LoopbackManager, buffer: &mut [u8]) -> Result<ReadStep, String> {
    match &mut manager.state {
        TransportState::Serial { port } => match port.read(buffer) {
            Ok(0) => Ok(ReadStep::Empty),
            Ok(n) => Ok(ReadStep::Data(buffer[..n].to_vec())),
            Err(ref e) if e.kind() == ErrorKind::TimedOut || e.kind() == ErrorKind::WouldBlock => {
                Ok(ReadStep::Empty)
            }
            Err(e) => Err(format!("Serial read error: {}", e)),
        },
        TransportState::Tcp { stream } => match stream.read(buffer) {
            Ok(0) => Ok(ReadStep::Closed),
            Ok(n) => Ok(ReadStep::Data(buffer[..n].to_vec())),
            Err(ref e) if e.kind() == ErrorKind::TimedOut || e.kind() == ErrorKind::WouldBlock => {
                Ok(ReadStep::Empty)
            }
            Err(ref e)
                if e.kind() == ErrorKind::ConnectionReset
                    || e.kind() == ErrorKind::ConnectionAborted
                    || e.kind() == ErrorKind::BrokenPipe =>
            {
                Ok(ReadStep::Closed)
            }
            Err(e) => Err(format!("TCP read error: {}", e)),
        },
        TransportState::Disconnected => Err("Not connected".to_string()),
    }
}

fn drain_reads(manager: &mut LoopbackManager) -> Result<ReadOutcome, String> {
    let mut collected: Vec<u8> = Vec::new();
    let mut buffer = vec![0u8; READ_BUFFER_BYTES];

    for _ in 0..READ_MAX_ROUNDS {
        match read_once(manager, &mut buffer)? {
            ReadStep::Data(bytes) => {
                let filled = bytes.len() >= READ_BUFFER_BYTES;
                collected.extend_from_slice(&bytes);
                if !filled {
                    break;
                }
            }
            ReadStep::Empty => break,
            ReadStep::Closed => return Ok(ReadOutcome::Closed(collected)),
        }
    }

    Ok(ReadOutcome::Data(collected))
}

#[tauri::command]
pub async fn tu_loopback_read(app: AppHandle) -> Result<Vec<u8>, String> {
    let outcome = tauri::async_runtime::spawn_blocking(|| -> Result<ReadOutcome, String> {
        let mut manager = lock_manager()?;
        drain_reads(&mut manager)
    })
    .await
    .map_err(|e| format!("Task join error: {}", e))??;

    match outcome {
        ReadOutcome::Data(bytes) => Ok(bytes),
        ReadOutcome::Closed(bytes) => {
            if let Ok(mut manager) = MANAGER.lock() {
                manager.disconnect();
            }
            emit_event(&app, "disconnected", Some("Peer closed connection".to_string()));
            Ok(bytes)
        }
    }
}

#[tauri::command]
pub fn tu_loopback_is_connected() -> Result<bool, String> {
    Ok(lock_manager()?.is_connected())
}
