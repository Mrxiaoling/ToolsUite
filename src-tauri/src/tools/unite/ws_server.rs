use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, OnceLock};
use tauri::{AppHandle, Emitter};
use tokio::net::TcpListener;
use tokio::sync::{mpsc, oneshot, Mutex, Notify};
use tokio::task::JoinHandle;
use tokio_tungstenite::accept_async;
use tokio_tungstenite::tungstenite::Message;

pub const WS_SERVER_EVENT: &str = "tu-ws-server-event";

/// Message sent from the WebSocket server to the frontend via Tauri events.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WsServerEvent {
    pub event_type: String,
    pub client_id: Option<u32>,
    pub client_addr: Option<String>,
    pub data: Option<Vec<u8>>,
    pub is_text: Option<bool>,
    pub port: Option<u16>,
    pub error: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WsClientInfo {
    pub client_id: u32,
    pub addr: String,
}

struct OutgoingWsMessage {
    data: Vec<u8>,
    is_text: bool,
}

struct ClientState {
    id: u32,
    addr: String,
    tx: mpsc::UnboundedSender<OutgoingWsMessage>,
}

struct WsServerState {
    running: bool,
    port: Option<u16>,
    clients: HashMap<u32, ClientState>,
    next_id: u32,
    cancel_tx: Option<oneshot::Sender<()>>,
    shutdown_notify: Option<Arc<Notify>>,
    accept_handle: Option<JoinHandle<()>>,
}

impl WsServerState {
    fn new() -> Self {
        Self {
            running: false,
            port: None,
            clients: HashMap::new(),
            next_id: 1,
            cancel_tx: None,
            shutdown_notify: None,
            accept_handle: None,
        }
    }
}

static SERVER_STATE: OnceLock<Arc<Mutex<WsServerState>>> = OnceLock::new();

fn get_server_state() -> &'static Arc<Mutex<WsServerState>> {
    SERVER_STATE.get_or_init(|| Arc::new(Mutex::new(WsServerState::new())))
}

fn make_event(
    event_type: &str,
    client_id: Option<u32>,
    client_addr: Option<String>,
    data: Option<Vec<u8>>,
    is_text: Option<bool>,
    port: Option<u16>,
    error: Option<String>,
) -> WsServerEvent {
    WsServerEvent {
        event_type: event_type.to_string(),
        client_id,
        client_addr,
        data,
        is_text,
        port,
        error,
    }
}

async fn stop_ws_server_inner(app: Option<&AppHandle>, require_running: bool) -> Result<(), String> {
    let state = get_server_state();
    let (cancel_tx, shutdown_notify, accept_handle, port) = {
        let mut server = state.lock().await;
        if !server.running && server.accept_handle.is_none() {
            if require_running {
                return Err("Server is not running".to_string());
            }
            return Ok(());
        }

        server.running = false;
        server.clients.clear();
        (
            server.cancel_tx.take(),
            server.shutdown_notify.take(),
            server.accept_handle.take(),
            server.port.take(),
        )
    };

    if let Some(tx) = cancel_tx {
        let _ = tx.send(());
    }
    if let Some(notify) = shutdown_notify {
        notify.notify_waiters();
    }

    if let Some(handle) = accept_handle {
        let _ = handle.await;
    } else if let Some(app_handle) = app {
        let _ = app_handle.emit(
            WS_SERVER_EVENT,
            make_event("stopped", None, None, None, None, port, None),
        );
    }

    Ok(())
}

/// Gracefully shuts down the WebSocket server (called on application exit).
pub async fn shutdown_ws_server() {
    let _ = stop_ws_server_inner(None, false).await;
}

/// Start the WebSocket server on a given port.
#[tauri::command]
pub async fn tu_ws_start_server(app: AppHandle, port: u16) -> Result<(), String> {
    if port == 0 {
        return Err("Port must be between 1 and 65535".to_string());
    }

    let state = get_server_state();
    {
        let server = state.lock().await;
        if server.running {
            return Err("Server is already running".to_string());
        }
    }

    let addr = format!("0.0.0.0:{}", port);
    let listener = match TcpListener::bind(&addr).await {
        Ok(listener) => listener,
        Err(error) => {
            let err_msg = format!("Failed to bind {}: {}", addr, error);
            let _ = app.emit(
                WS_SERVER_EVENT,
                make_event("error", None, None, None, None, Some(port), Some(err_msg.clone())),
            );
            return Err(err_msg);
        }
    };

    let (cancel_tx, mut cancel_rx) = oneshot::channel::<()>();
    let shutdown_notify = Arc::new(Notify::new());

    let mut server = state.lock().await;
    if server.running {
        return Err("Server is already running".to_string());
    }

    let state_clone = Arc::clone(state);
    let app_clone = app.clone();
    let notify_clone = Arc::clone(&shutdown_notify);

    server.running = true;
    server.port = Some(port);
    server.clients.clear();
    server.next_id = 1;
    server.cancel_tx = Some(cancel_tx);
    server.shutdown_notify = Some(shutdown_notify);

    let accept_handle = tokio::spawn(async move {
        let _ = app_clone.emit(
            WS_SERVER_EVENT,
            make_event("started", None, None, None, None, Some(port), None),
        );

        loop {
            tokio::select! {
                biased;
                _ = &mut cancel_rx => {
                    break;
                }
                accept_result = listener.accept() => {
                    match accept_result {
                        Ok((tcp_stream, peer_addr)) => {
                            let state = Arc::clone(&state_clone);
                            let app = app_clone.clone();
                            let client_shutdown = Arc::clone(&notify_clone);

                            tokio::spawn(async move {
                                let peer_str = peer_addr.to_string();

                                let client_id = {
                                    let mut server = state.lock().await;
                                    if !server.running {
                                        return;
                                    }
                                    let id = server.next_id;
                                    server.next_id = server.next_id.wrapping_add(1).max(1);
                                    id
                                };

                                let ws_stream = match accept_async(tcp_stream).await {
                                    Ok(ws) => ws,
                                    Err(error) => {
                                        tracing::warn!("WebSocket handshake error from {}: {}", peer_str, error);
                                        return;
                                    }
                                };

                                let (mut ws_write, mut ws_read) = ws_stream.split();
                                let (tx, mut rx) = mpsc::unbounded_channel::<OutgoingWsMessage>();

                                {
                                    let mut server = state.lock().await;
                                    if !server.running {
                                        return;
                                    }
                                    server.clients.insert(
                                        client_id,
                                        ClientState {
                                            id: client_id,
                                            addr: peer_str.clone(),
                                            tx,
                                        },
                                    );
                                }

                                let _ = app.emit(
                                    WS_SERVER_EVENT,
                                    make_event(
                                        "client-connected",
                                        Some(client_id),
                                        Some(peer_str.clone()),
                                        None,
                                        None,
                                        None,
                                        None,
                                    ),
                                );

                                let write_shutdown = Arc::clone(&client_shutdown);
                                let write_task = tokio::spawn(async move {
                                    loop {
                                        tokio::select! {
                                            biased;
                                            _ = write_shutdown.notified() => {
                                                let _ = ws_write.send(Message::Close(None)).await;
                                                break;
                                            }
                                            maybe_msg = rx.recv() => {
                                                match maybe_msg {
                                                    Some(msg) => {
                                                        let frame = if msg.is_text {
                                                            Message::Text(String::from_utf8_lossy(&msg.data).into_owned())
                                                        } else {
                                                            Message::Binary(msg.data)
                                                        };
                                                        if let Err(error) = ws_write.send(frame).await {
                                                            tracing::debug!("WS write error for client {}: {}", client_id, error);
                                                            break;
                                                        }
                                                    }
                                                    None => break,
                                                }
                                            }
                                        }
                                    }
                                });

                                loop {
                                    tokio::select! {
                                        biased;
                                        _ = client_shutdown.notified() => {
                                            break;
                                        }
                                        item = ws_read.next() => {
                                            match item {
                                                Some(Ok(Message::Text(text))) => {
                                                    let bytes = text.into_bytes();
                                                    let _ = app.emit(
                                                        WS_SERVER_EVENT,
                                                        make_event(
                                                            "message",
                                                            Some(client_id),
                                                            Some(peer_str.clone()),
                                                            Some(bytes),
                                                            Some(true),
                                                            None,
                                                            None,
                                                        ),
                                                    );
                                                }
                                                Some(Ok(Message::Binary(data))) => {
                                                    let _ = app.emit(
                                                        WS_SERVER_EVENT,
                                                        make_event(
                                                            "message",
                                                            Some(client_id),
                                                            Some(peer_str.clone()),
                                                            Some(data),
                                                            Some(false),
                                                            None,
                                                            None,
                                                        ),
                                                    );
                                                }
                                                Some(Ok(Message::Close(_))) | None => break,
                                                Some(Ok(Message::Ping(_)))
                                                | Some(Ok(Message::Pong(_)))
                                                | Some(Ok(Message::Frame(_))) => {}
                                                Some(Err(error)) => {
                                                    tracing::debug!("WS read error for client {}: {}", client_id, error);
                                                    break;
                                                }
                                            }
                                        }
                                    }
                                }

                                write_task.abort();
                                {
                                    let mut server = state.lock().await;
                                    server.clients.remove(&client_id);
                                }
                                let _ = app.emit(
                                    WS_SERVER_EVENT,
                                    make_event(
                                        "client-disconnected",
                                        Some(client_id),
                                        Some(peer_str),
                                        None,
                                        None,
                                        None,
                                        None,
                                    ),
                                );
                            });
                        }
                        Err(error) => {
                            tracing::debug!("WebSocket accept error: {}", error);
                        }
                    }
                }
            }
        }

        notify_clone.notify_waiters();
        {
            let mut server = state_clone.lock().await;
            server.clients.clear();
            server.running = false;
            server.port = None;
            server.cancel_tx = None;
            server.shutdown_notify = None;
        }
        let _ = app_clone.emit(
            WS_SERVER_EVENT,
            make_event("stopped", None, None, None, None, Some(port), None),
        );
    });

    server.accept_handle = Some(accept_handle);
    Ok(())
}

/// Stop the WebSocket server cleanly.
#[tauri::command]
pub async fn tu_ws_stop_server(app: AppHandle) -> Result<(), String> {
    stop_ws_server_inner(Some(&app), true).await
}

/// Send data to a specific client or broadcast to all connected clients.
#[tauri::command]
pub async fn tu_ws_send_message(
    client_id: Option<u32>,
    data: Vec<u8>,
    is_text: Option<bool>,
) -> Result<(), String> {
    let state = get_server_state();
    let server = state.lock().await;

    if !server.running {
        return Err("Server is not running".to_string());
    }

    let as_text = is_text.unwrap_or(false);
    match client_id {
        Some(cid) => match server.clients.get(&cid) {
            Some(client) => {
                client
                    .tx
                    .send(OutgoingWsMessage {
                        data,
                        is_text: as_text,
                    })
                    .map_err(|_| format!("Failed to send to client {}", cid))?;
            }
            None => return Err(format!("Client {} not found", cid)),
        },
        None => {
            if server.clients.is_empty() {
                return Err("No connected clients".to_string());
            }
            for client in server.clients.values() {
                let _ = client.tx.send(OutgoingWsMessage {
                    data: data.clone(),
                    is_text: as_text,
                });
            }
        }
    }

    Ok(())
}

/// Get the list of connected clients.
#[tauri::command]
pub async fn tu_ws_get_clients() -> Result<Vec<WsClientInfo>, String> {
    let state = get_server_state();
    let server = state.lock().await;

    let mut clients: Vec<WsClientInfo> = server
        .clients
        .values()
        .map(|client| WsClientInfo {
            client_id: client.id,
            addr: client.addr.clone(),
        })
        .collect();
    clients.sort_by_key(|client| client.client_id);

    Ok(clients)
}

/// Check if the WebSocket server is currently running.
#[tauri::command]
pub async fn tu_ws_is_running() -> Result<bool, String> {
    let state = get_server_state();
    let server = state.lock().await;
    Ok(server.running)
}
