use local_ip_address::list_afinet_netifas;
use rayon::prelude::*;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeSet, HashMap},
    net::{IpAddr, SocketAddr, TcpStream, ToSocketAddrs},
    process::{Command, Stdio},
    time::{Duration, Instant},
};
use sysinfo::{Pid, System};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

use crate::tools::unite::ApiResponse;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortInspectRequest {
    pub start_port: u16,
    pub end_port: u16,
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PortInspectionRecord {
    pub protocol: String,
    pub port: u16,
    pub local_address: String,
    pub remote_address: String,
    pub state: Option<String>,
    pub pid: u32,
    pub process_name: String,
    pub process_path: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KillProcessRequest {
    pub pid: u32,
    pub elevate: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IpRangeScanRequest {
    pub start_ip: String,
    pub end_ip: String,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IpScanRecord {
    pub ip: String,
    pub reachable: bool,
    pub latency_ms: Option<u128>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PortRangeScanRequest {
    pub host: String,
    pub start_port: u16,
    pub end_port: u16,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PortScanRecord {
    pub port: u16,
    pub open: bool,
    pub latency_ms: Option<u128>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PortScanSummary {
    pub host: String,
    pub resolved_ip: String,
    pub records: Vec<PortScanRecord>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IpLookupRequest {
    pub query: String,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct IpLookupSummary {
    pub query: String,
    pub resolved_ip: Option<String>,
    pub country: Option<String>,
    pub region: Option<String>,
    pub city: Option<String>,
    pub isp: Option<String>,
    pub org: Option<String>,
    pub local_ips: Vec<String>,
    pub public_ip: Option<String>,
}

#[derive(Deserialize)]
struct PublicIpResponse {
    ip: String,
}

#[derive(Deserialize)]
struct IpWhoIsConnection {
    isp: Option<String>,
    org: Option<String>,
}

#[derive(Deserialize)]
struct IpWhoIsResponse {
    success: bool,
    ip: Option<String>,
    country: Option<String>,
    region: Option<String>,
    city: Option<String>,
    connection: Option<IpWhoIsConnection>,
    message: Option<String>,
}

fn normalize_port_range(start_port: u16, end_port: u16) -> Result<(u16, u16), String> {
    if start_port == 0 || end_port == 0 {
        return Err("Port range must start at 1".to_string());
    }
    if start_port > end_port {
        return Err("Port range start cannot exceed end".to_string());
    }
    Ok((start_port, end_port))
}

fn parse_ipv4_to_u32(ip: &str) -> Result<u32, String> {
    let parts = ip.trim().split('.').collect::<Vec<_>>();
    if parts.len() != 4 {
        return Err("IP range is invalid".to_string());
    }

    let mut total = 0u32;
    for part in parts {
        let value = part
            .parse::<u8>()
            .map_err(|_| "IP range is invalid".to_string())? as u32;
        total = (total << 8) | value;
    }

    Ok(total)
}

fn u32_to_ipv4(value: u32) -> String {
    format!(
        "{}.{}.{}.{}",
        (value >> 24) & 0xff,
        (value >> 16) & 0xff,
        (value >> 8) & 0xff,
        value & 0xff
    )
}

fn expand_ipv4_range(start: &str, end: &str, limit: usize) -> Result<Vec<String>, String> {
    let start_value = parse_ipv4_to_u32(start)?;
    let end_value = parse_ipv4_to_u32(end)?;
    if start_value > end_value {
        return Err("IP range start cannot exceed end".to_string());
    }

    let count = (end_value - start_value) as usize + 1;
    if count > limit {
        return Err(format!("IP count cannot exceed {}", limit));
    }

    Ok((start_value..=end_value).map(u32_to_ipv4).collect())
}

fn parse_port_from_endpoint(endpoint: &str) -> Option<u16> {
    endpoint.rsplit(':').next()?.parse::<u16>().ok()
}

fn get_process_details(system: &System, pid: u32) -> (String, Option<String>) {
    if let Some(process) = system.process(Pid::from_u32(pid)) {
        let name = process.name().to_string_lossy().to_string();
        let path = process.exe().map(|path| path.to_string_lossy().to_string());
        return (name, path);
    }

    ("Unknown".to_string(), None)
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RawPortEntry {
    protocol: String,
    port: u16,
    local_address: String,
    remote_address: String,
    state: Option<String>,
    pid: u32,
    fallback_name: Option<String>,
}

#[cfg(any(target_os = "windows", test))]
fn parse_windows_netstat_lines(stdout: &str, start_port: u16, end_port: u16) -> Vec<RawPortEntry> {
    let mut entries = Vec::new();
    for line in stdout.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("TCP") {
            let columns = trimmed.split_whitespace().collect::<Vec<_>>();
            if columns.len() < 5 {
                continue;
            }
            let local_address = columns[1].to_string();
            let remote_address = columns[2].to_string();
            let state = Some(columns[3].to_string());
            let pid = match columns[4].parse::<u32>() {
                Ok(value) => value,
                Err(_) => continue,
            };
            let port = match parse_port_from_endpoint(&local_address) {
                Some(value) => value,
                None => continue,
            };
            if port < start_port || port > end_port {
                continue;
            }
            entries.push(RawPortEntry {
                protocol: "TCP".to_string(),
                port,
                local_address,
                remote_address,
                state,
                pid,
                fallback_name: None,
            });
        } else if trimmed.starts_with("UDP") {
            let columns = trimmed.split_whitespace().collect::<Vec<_>>();
            if columns.len() < 4 {
                continue;
            }
            let local_address = columns[1].to_string();
            let remote_address = columns[2].to_string();
            let pid = match columns[3].parse::<u32>() {
                Ok(value) => value,
                Err(_) => continue,
            };
            let port = match parse_port_from_endpoint(&local_address) {
                Some(value) => value,
                None => continue,
            };
            if port < start_port || port > end_port {
                continue;
            }
            entries.push(RawPortEntry {
                protocol: "UDP".to_string(),
                port,
                local_address,
                remote_address,
                state: None,
                pid,
                fallback_name: None,
            });
        }
    }
    entries
}

#[cfg(any(not(target_os = "windows"), test))]
fn parse_unix_lsof_lines(stdout: &str, start_port: u16, end_port: u16) -> Vec<RawPortEntry> {
    let mut entries = Vec::new();
    for line in stdout.lines().skip(1) {
        let columns = line.split_whitespace().collect::<Vec<_>>();
        if columns.len() < 9 {
            continue;
        }
        let command_name = columns[0].to_string();
        let pid = match columns[1].parse::<u32>() {
            Ok(value) => value,
            Err(_) => continue,
        };
        let protocol = columns[7].to_ascii_uppercase();
        if protocol != "TCP" && protocol != "UDP" {
            continue;
        }

        let name_col = columns[8];
        let state = columns.get(9).map(|token| {
            token
                .trim_start_matches('(')
                .trim_end_matches(')')
                .to_string()
        });

        let (local_address, remote_address) = match name_col.split_once("->") {
            Some((local, remote)) => (local.to_string(), remote.to_string()),
            None => (name_col.to_string(), "*:*".to_string()),
        };

        let port = match parse_port_from_endpoint(&local_address) {
            Some(value) => value,
            None => continue,
        };
        if port < start_port || port > end_port {
            continue;
        }

        entries.push(RawPortEntry {
            protocol,
            port,
            local_address,
            remote_address,
            state,
            pid,
            fallback_name: Some(command_name),
        });
    }
    entries
}

fn finalize_port_records(raw_entries: Vec<RawPortEntry>) -> Vec<PortInspectionRecord> {
    let mut system = System::new_all();
    system.refresh_all();

    let mut results = Vec::new();
    let mut seen = BTreeSet::new();
    let mut process_cache: HashMap<u32, (String, Option<String>)> = HashMap::new();

    for entry in raw_entries {
        let dedupe_key = format!(
            "{}:{}:{}:{}",
            entry.protocol, entry.pid, entry.local_address, entry.remote_address
        );
        if !seen.insert(dedupe_key) {
            continue;
        }

        let fallback_name = entry.fallback_name;
        let details = process_cache
            .entry(entry.pid)
            .or_insert_with(|| {
                let (name, path) = get_process_details(&system, entry.pid);
                if name == "Unknown" {
                    if let Some(cmd) = fallback_name {
                        return (cmd, path);
                    }
                }
                (name, path)
            })
            .clone();

        results.push(PortInspectionRecord {
            protocol: entry.protocol,
            port: entry.port,
            local_address: entry.local_address,
            remote_address: entry.remote_address,
            state: entry.state,
            pid: entry.pid,
            process_name: details.0,
            process_path: details.1,
        });
    }

    results.sort_by_key(|record| (record.port, record.protocol.clone(), record.pid));
    results
}

#[cfg(target_os = "windows")]
fn collect_port_records(
    start_port: u16,
    end_port: u16,
) -> Result<Vec<PortInspectionRecord>, String> {
    let mut raw_entries = Vec::new();

    for protocol_arg in ["tcp", "udp"] {
        let output = Command::new("netstat")
            .args(["-ano", "-p", protocol_arg])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|error| format!("Failed to inspect local ports: {}", error))?;

        if !output.status.success() {
            return Err("Failed to inspect local ports".to_string());
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        raw_entries.extend(parse_windows_netstat_lines(&stdout, start_port, end_port));
    }

    Ok(finalize_port_records(raw_entries))
}

#[cfg(not(target_os = "windows"))]
fn collect_port_records(
    start_port: u16,
    end_port: u16,
) -> Result<Vec<PortInspectionRecord>, String> {
    let output = Command::new("lsof")
        .args(["-nP", "-iTCP", "-iUDP"])
        .output()
        .map_err(|error| format!("Failed to inspect local ports via lsof: {}", error))?;

    let stdout = String::from_utf8_lossy(&output.stdout);
    if !output.status.success() && stdout.trim().is_empty() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        if !stderr.is_empty() {
            return Err(format!("Failed to inspect local ports: {}", stderr));
        }
        return Ok(Vec::new());
    }

    let raw_entries = parse_unix_lsof_lines(&stdout, start_port, end_port);
    Ok(finalize_port_records(raw_entries))
}

#[cfg(target_os = "windows")]
fn run_taskkill(pid: u32) -> Result<(), String> {
    let output = Command::new("taskkill")
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|error| format!("Failed to terminate process: {}", error))?;

    if output.status.success() {
        return Ok(());
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let detail = if !stderr.is_empty() { stderr } else { stdout };
    Err(if detail.is_empty() {
        "Failed to terminate process".to_string()
    } else {
        detail
    })
}

#[cfg(target_os = "windows")]
fn run_elevated_taskkill(pid: u32) -> Result<(), String> {
    let script = format!(
        "$process = Start-Process taskkill -ArgumentList '/PID {} /T /F' -Verb RunAs -Wait -PassThru; exit $process.ExitCode",
        pid
    );

    let output = Command::new("powershell")
        .args(["-NoProfile", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|error| format!("Failed to request administrator privileges: {}", error))?;

    if output.status.success() {
        return Ok(());
    }

    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let detail = if !stderr.is_empty() { stderr } else { stdout };
    Err(if detail.is_empty() {
        "Administrator process termination was cancelled or failed".to_string()
    } else {
        detail
    })
}

#[cfg(target_os = "windows")]
fn kill_process_impl(pid: u32, elevate: bool) -> Result<(), String> {
    if pid == 0 {
        return Err("Invalid process ID".to_string());
    }
    match run_taskkill(pid) {
        Ok(()) => Ok(()),
        Err(error) => {
            if elevate {
                run_elevated_taskkill(pid)
            } else {
                Err(error)
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn kill_process_impl(pid: u32, elevate: bool) -> Result<(), String> {
    if pid == 0 {
        return Err("Invalid process ID".to_string());
    }
    let pid_str = pid.to_string();
    let output = Command::new("kill")
        .args(["-9", &pid_str])
        .output()
        .map_err(|error| format!("Failed to terminate process: {}", error))?;

    if output.status.success() {
        return Ok(());
    }

    if elevate {
        let elevated = Command::new("pkexec")
            .args(["kill", "-9", &pid_str])
            .output()
            .map_err(|error| format!("Failed to request elevated privileges: {}", error))?;
        if elevated.status.success() {
            return Ok(());
        }
        let detail = String::from_utf8_lossy(&elevated.stderr).trim().to_string();
        return Err(if detail.is_empty() {
            "Elevated process termination failed".to_string()
        } else {
            detail
        });
    }

    let detail = String::from_utf8_lossy(&output.stderr).trim().to_string();
    Err(if detail.is_empty() {
        "Failed to terminate process".to_string()
    } else {
        detail
    })
}

#[cfg(target_os = "windows")]
fn ping_host(ip: &str, timeout_ms: u64) -> IpScanRecord {
    let started_at = Instant::now();
    let status = Command::new("ping")
        .args(["-n", "1", "-w", &timeout_ms.to_string(), ip])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .status();

    let reachable = status.map(|value| value.success()).unwrap_or(false);
    IpScanRecord {
        ip: ip.to_string(),
        reachable,
        latency_ms: reachable.then(|| started_at.elapsed().as_millis()),
    }
}

#[cfg(not(target_os = "windows"))]
fn ping_host(ip: &str, timeout_ms: u64) -> IpScanRecord {
    let started_at = Instant::now();
    let timeout_secs = ((timeout_ms + 999) / 1000).max(1);
    let status = Command::new("ping")
        .args(["-c", "1", "-W", &timeout_secs.to_string(), ip])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();

    let reachable = status.map(|value| value.success()).unwrap_or(false);
    IpScanRecord {
        ip: ip.to_string(),
        reachable,
        latency_ms: reachable.then(|| started_at.elapsed().as_millis()),
    }
}

fn resolve_host_ip(host: &str) -> Result<String, String> {
    let trimmed = host.trim();
    if trimmed.is_empty() {
        return Err("Host cannot be empty".to_string());
    }
    if trimmed.parse::<IpAddr>().is_ok() {
        return Ok(trimmed.to_string());
    }

    let addrs = format!("{}:0", trimmed)
        .to_socket_addrs()
        .map_err(|_| "Host could not be resolved".to_string())?
        .collect::<Vec<_>>();

    addrs
        .iter()
        .find(|addr| matches!(addr.ip(), IpAddr::V4(_)))
        .map(|addr| addr.ip().to_string())
        .or_else(|| addrs.first().map(|addr| addr.ip().to_string()))
        .ok_or_else(|| "Host could not be resolved".to_string())
}

fn scan_tcp_port(ip: &str, port: u16, timeout: Duration) -> Option<PortScanRecord> {
    let ip_addr = ip.parse::<IpAddr>().ok()?;
    let socket = SocketAddr::new(ip_addr, port);
    let started_at = Instant::now();

    TcpStream::connect_timeout(&socket, timeout)
        .ok()
        .map(|_| PortScanRecord {
            port,
            open: true,
            latency_ms: Some(started_at.elapsed().as_millis()),
        })
}

fn get_local_ips() -> Vec<String> {
    let mut local_ips = list_afinet_netifas()
        .map(|items| {
            items
                .into_iter()
                .map(|(_, ip)| ip.to_string())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    local_ips.sort();
    local_ips.dedup();
    local_ips
}

fn get_public_ip() -> Option<String> {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()
        .ok()?
        .get("https://api.ipify.org?format=json")
        .send()
        .ok()?
        .json::<PublicIpResponse>()
        .ok()
        .map(|response| response.ip)
}

#[tauri::command]
pub async fn tu_inspect_local_ports(
    request: PortInspectRequest,
) -> ApiResponse<Vec<PortInspectionRecord>> {
    let (start_port, end_port) = match normalize_port_range(request.start_port, request.end_port) {
        Ok(range) => range,
        Err(error) => return ApiResponse::err(error),
    };

    match tauri::async_runtime::spawn_blocking(move || collect_port_records(start_port, end_port))
        .await
    {
        Ok(Ok(records)) => ApiResponse::ok(records),
        Ok(Err(error)) => ApiResponse::err(error),
        Err(error) => ApiResponse::err(format!("Task join error: {}", error)),
    }
}

#[tauri::command]
pub async fn tu_kill_process(request: KillProcessRequest) -> ApiResponse<bool> {
    let pid = request.pid;
    let elevate = request.elevate.unwrap_or(false);

    match tauri::async_runtime::spawn_blocking(move || kill_process_impl(pid, elevate)).await {
        Ok(Ok(())) => ApiResponse::ok(true),
        Ok(Err(error)) => ApiResponse::err(error),
        Err(error) => ApiResponse::err(format!("Task join error: {}", error)),
    }
}

#[tauri::command]
pub async fn tu_scan_ip_range(request: IpRangeScanRequest) -> ApiResponse<Vec<IpScanRecord>> {
    let ips = match expand_ipv4_range(&request.start_ip, &request.end_ip, 1024) {
        Ok(values) => values,
        Err(error) => return ApiResponse::err(error),
    };
    let timeout = request.timeout_ms.unwrap_or(800);

    match tauri::async_runtime::spawn_blocking(move || {
        ips.par_iter()
            .map(|ip| ping_host(ip, timeout))
            .collect::<Vec<_>>()
    })
    .await
    {
        Ok(records) => ApiResponse::ok(records),
        Err(error) => ApiResponse::err(format!("Task join error: {}", error)),
    }
}

#[tauri::command]
pub async fn tu_scan_tcp_ports(request: PortRangeScanRequest) -> ApiResponse<PortScanSummary> {
    let (start_port, end_port) = match normalize_port_range(request.start_port, request.end_port) {
        Ok(range) => range,
        Err(error) => return ApiResponse::err(error),
    };
    if end_port - start_port > 2047 {
        return ApiResponse::err("Port count cannot exceed 2048");
    }

    let host = request.host;
    let timeout = Duration::from_millis(request.timeout_ms.unwrap_or(300));

    match tauri::async_runtime::spawn_blocking(move || -> Result<PortScanSummary, String> {
        let resolved_ip = resolve_host_ip(&host)?;
        let mut records = (start_port..=end_port)
            .into_par_iter()
            .filter_map(|port| scan_tcp_port(&resolved_ip, port, timeout))
            .collect::<Vec<_>>();
        records.sort_by_key(|record| record.port);

        Ok(PortScanSummary {
            host,
            resolved_ip,
            records,
        })
    })
    .await
    {
        Ok(Ok(summary)) => ApiResponse::ok(summary),
        Ok(Err(error)) => ApiResponse::err(error),
        Err(error) => ApiResponse::err(format!("Task join error: {}", error)),
    }
}

#[tauri::command]
pub async fn tu_lookup_ip_address(request: IpLookupRequest) -> ApiResponse<IpLookupSummary> {
    let query = request.query.trim().to_string();

    match tauri::async_runtime::spawn_blocking(move || -> Result<IpLookupSummary, String> {
        let local_ips = get_local_ips();
        let public_ip = get_public_ip();

        if query.is_empty() {
            return Ok(IpLookupSummary {
                query,
                resolved_ip: None,
                country: None,
                region: None,
                city: None,
                isp: None,
                org: None,
                local_ips,
                public_ip,
            });
        }

        let resolved_ip = resolve_host_ip(&query)?;

        let client = reqwest::blocking::Client::builder()
            .timeout(Duration::from_secs(6))
            .build()
            .map_err(|error| format!("Failed to create request client: {}", error))?;

        let response = client
            .get(format!("https://ipwho.is/{}", resolved_ip))
            .send()
            .and_then(|response| response.json::<IpWhoIsResponse>())
            .map_err(|error| format!("Failed to query IP information: {}", error))?;

        if !response.success {
            return Err(response
                .message
                .unwrap_or_else(|| "Failed to query IP information".to_string()));
        }

        Ok(IpLookupSummary {
            query,
            resolved_ip: response.ip.or(Some(resolved_ip)),
            country: response.country,
            region: response.region,
            city: response.city,
            isp: response
                .connection
                .as_ref()
                .and_then(|connection| connection.isp.clone()),
            org: response.connection.and_then(|connection| connection.org),
            local_ips,
            public_ip,
        })
    })
    .await
    {
        Ok(Ok(summary)) => ApiResponse::ok(summary),
        Ok(Err(error)) => ApiResponse::err(error),
        Err(error) => ApiResponse::err(format!("Task join error: {}", error)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expands_ipv4_ranges_and_enforces_limits() {
        let result = expand_ipv4_range("192.168.1.1", "192.168.1.3", 16).unwrap();
        assert_eq!(result, vec!["192.168.1.1", "192.168.1.2", "192.168.1.3"]);

        assert!(expand_ipv4_range("192.168.1.10", "192.168.1.2", 16).is_err());
        assert!(expand_ipv4_range("192.168.1.1", "192.168.1.20", 10).is_err());
        assert!(expand_ipv4_range("999.1.1.1", "999.1.1.2", 10).is_err());
    }

    #[test]
    fn parses_ports_and_ranges() {
        assert_eq!(normalize_port_range(80, 443).unwrap(), (80, 443));
        assert!(normalize_port_range(0, 80).is_err());
        assert!(normalize_port_range(443, 80).is_err());

        assert_eq!(parse_port_from_endpoint("127.0.0.1:8080"), Some(8080));
        assert_eq!(parse_port_from_endpoint("[::1]:443"), Some(443));
        assert_eq!(parse_port_from_endpoint("*:5353"), Some(5353));
        assert_eq!(parse_port_from_endpoint("*:*"), None);
    }

    #[test]
    fn parses_windows_netstat_output() {
        let sample = "\
Active Connections

  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:80             0.0.0.0:0              LISTENING       1234
  TCP    [::1]:8080             [::]:0                 LISTENING       5678
  UDP    0.0.0.0:53             *:*                                    4321
  TCP    127.0.0.1:9000         0.0.0.0:0              LISTENING       9999
";
        let entries = parse_windows_netstat_lines(sample, 50, 8100);
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].protocol, "TCP");
        assert_eq!(entries[0].port, 80);
        assert_eq!(entries[0].pid, 1234);
        assert_eq!(entries[0].state.as_deref(), Some("LISTENING"));
        assert_eq!(entries[1].port, 8080);
        assert_eq!(entries[2].protocol, "UDP");
        assert_eq!(entries[2].port, 53);
        assert_eq!(entries[2].state, None);
    }

    #[test]
    fn parses_unix_lsof_output() {
        let sample = "\
COMMAND   PID USER   FD   TYPE DEVICE SIZE/OFF NODE NAME
nginx    1001 root    6u  IPv4 0x1234      0t0  TCP *:80 (LISTEN)
node     2002 user   20u  IPv6 0x5678      0t0  TCP [::1]:3000->[::1]:54321 (ESTABLISHED)
dnsmasq  3003 root    4u  IPv4 0x9999      0t0  UDP *:53
";
        let entries = parse_unix_lsof_lines(sample, 50, 3500);
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].protocol, "TCP");
        assert_eq!(entries[0].port, 80);
        assert_eq!(entries[0].state.as_deref(), Some("LISTEN"));
        assert_eq!(entries[1].port, 3000);
        assert_eq!(entries[1].remote_address, "[::1]:54321");
        assert_eq!(entries[1].state.as_deref(), Some("ESTABLISHED"));
        assert_eq!(entries[2].protocol, "UDP");
        assert_eq!(entries[2].port, 53);
        assert_eq!(entries[2].fallback_name.as_deref(), Some("dnsmasq"));
    }
}
