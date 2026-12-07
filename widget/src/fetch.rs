//! The widget's one request: `GET /api/widget` on the dashboard.
//!
//! Two dashboards can be up: the Docker one behind Traefik and the npm one. Windows
//! does not resolve `*.localhost` (browsers special-case it), so the connection always
//! goes to loopback and the `Host` header stays the real one for Traefik's routing.
//! The request is HTTP/1.0 so that the answer is never chunked: the body is everything
//! after the headers. Redirects are not followed.
//!
//! The npm server's port can be changed (`--port`, `CCA_PORT`): the server records it in
//! the data dir's `server.json`, the one file the widget reads there.

use std::env;
use std::ffi::OsString;
use std::fs;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::Deserialize;

use crate::view::WidgetView;

/// Where a dashboard listens and the `Host` it routes on, which a click also opens.
#[derive(Clone, Debug, PartialEq)]
pub struct Dashboard {
    host: String,
    port: u16,
}

impl Dashboard {
    fn traefik() -> Self {
        Self {
            host: "analytics.claudecode.localhost".to_owned(),
            port: 80,
        }
    }

    /// The npm package's server.
    fn npm(port: u16) -> Self {
        Self {
            host: format!("localhost:{port}"),
            port,
        }
    }

    fn url(&self) -> String {
        format!("http://{}/", self.host)
    }
}

/// The npm server's port when neither `--port` nor `CCA_PORT` changes it.
const DEFAULT_NPM_PORT: u16 = 4747;

/// The dashboard that answered last, tried first next time.
static ACTIVE: Mutex<Option<Dashboard>> = Mutex::new(None);
const TIMEOUT: Duration = Duration::from_secs(10);
/// The answer is a few hundred bytes; anything much larger is not the API.
const MAX_ANSWER: u64 = 64 * 1024;

fn request(host: &str, path: &str) -> String {
    format!("GET {path} HTTP/1.0\r\nHost: {host}\r\nAccept: application/json\r\nConnection: close\r\n\r\n")
}

fn parse(answer: &[u8]) -> Result<WidgetView, String> {
    let split = answer
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .ok_or("incomplete answer")?;
    let (head, body) = (&answer[..split], &answer[split + 4..]);
    let head = std::str::from_utf8(head).map_err(|_| "bad headers")?;
    let status = head
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .ok_or("no status line")?;
    if status != "200" {
        return Err(format!("HTTP {status}"));
    }
    serde_json::from_slice(body).map_err(|error| format!("bad answer: {error}"))
}

/// Asks the dashboard on `address` (always loopback) for the widget view.
fn fetch_from(address: SocketAddr, host: &str, path: &str) -> Result<WidgetView, String> {
    let mut stream = TcpStream::connect_timeout(&address, TIMEOUT).map_err(|error| error.to_string())?;
    stream.set_read_timeout(Some(TIMEOUT)).map_err(|error| error.to_string())?;
    stream.set_write_timeout(Some(TIMEOUT)).map_err(|error| error.to_string())?;
    stream
        .write_all(request(host, path).as_bytes())
        .map_err(|error| error.to_string())?;
    let mut answer = Vec::new();
    stream
        .take(MAX_ANSWER)
        .read_to_end(&mut answer)
        .map_err(|error| error.to_string())?;
    parse(&answer)
}

/// Tries the candidates, the last one that answered first. Returns its index and view.
fn fetch_first(candidates: &[Dashboard], first: usize) -> Result<(usize, WidgetView), String> {
    let mut errors = Vec::new();
    for offset in 0..candidates.len() {
        let index = (first + offset) % candidates.len();
        let dashboard = &candidates[index];
        let address = SocketAddr::from((Ipv4Addr::LOCALHOST, dashboard.port));
        match fetch_from(address, &dashboard.host, "/api/widget") {
            Ok(view) => return Ok((index, view)),
            Err(error) => errors.push(format!("{}: {error}", dashboard.host)),
        }
    }
    Err(errors.join("; "))
}

/// The data dir as the server resolves it (`dataDir`, `src/collector/store.ts`).
fn data_dir(custom: Option<OsString>, home: Option<OsString>) -> Option<PathBuf> {
    custom
        .map(PathBuf::from)
        .or_else(|| Some(PathBuf::from(home?).join(".claude-code-analytics")))
}

#[derive(Deserialize)]
struct ServerFile {
    port: u16,
}

/// The port the npm server recorded when it started (`saveServerPort`,
/// `src/collector/store.ts`), if any. Only a number is read, never an address.
fn recorded_port(data_dir: &Path) -> Option<u16> {
    let content = fs::read(data_dir.join("server.json")).ok()?;
    let file: ServerFile = serde_json::from_slice(&content).ok()?;
    (file.port != 0).then_some(file.port)
}

/// Traefik, the npm server on its recorded port, then on the default one. The record
/// outlives its server, so it never hides a dashboard on the default port (the Docker
/// file publishes it there).
fn candidates(recorded: Option<u16>) -> Vec<Dashboard> {
    let mut list = vec![Dashboard::traefik()];
    list.extend(recorded.filter(|port| *port != DEFAULT_NPM_PORT).map(Dashboard::npm));
    list.push(Dashboard::npm(DEFAULT_NPM_PORT));
    list
}

pub fn fetch() -> Result<WidgetView, String> {
    // Read at each poll: a server restarted on another port is found without restarting the widget.
    let recorded = data_dir(env::var_os("CCA_DATA_DIR"), env::var_os("USERPROFILE"))
        .and_then(|dir| recorded_port(&dir));
    let candidates = candidates(recorded);
    // Not held while fetching: a click reads it from the window's thread.
    let last = ACTIVE.lock().unwrap().clone();
    let first = last
        .and_then(|last| candidates.iter().position(|candidate| *candidate == last))
        .unwrap_or(0);
    let (index, view) = fetch_first(&candidates, first)?;
    *ACTIVE.lock().unwrap() = Some(candidates[index].clone());
    Ok(view)
}

/// The address a click opens: the dashboard that answered last.
pub fn dashboard_url() -> String {
    let active = ACTIVE.lock().unwrap();
    active.as_ref().map_or_else(|| Dashboard::traefik().url(), Dashboard::url)
}

#[cfg(test)]
mod tests {
    use std::net::TcpListener;
    use std::thread;

    use super::*;

    const BODY: &str = r#"{"fiveHour":{"estimated":false,"limit":95,"percent":42},"generatedAt":"x","weekly":{"estimated":false,"limit":98}}"#;

    fn serve(answer: String) -> (SocketAddr, thread::JoinHandle<String>) {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let address = listener.local_addr().unwrap();
        let handle = thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut received = [0; 1024];
            let size = stream.read(&mut received).unwrap();
            stream.write_all(answer.as_bytes()).unwrap();
            String::from_utf8_lossy(&received[..size]).into_owned()
        });
        (address, handle)
    }

    #[test]
    fn asks_for_the_route_with_the_real_host_header() {
        let (address, handle) = serve(format!("HTTP/1.0 200 OK\r\n\r\n{BODY}"));
        fetch_from(address, &Dashboard::traefik().host, "/api/widget").unwrap();
        let received = handle.join().unwrap();
        assert!(received.starts_with("GET /api/widget HTTP/1.0\r\n"));
        assert!(received.contains("Host: analytics.claudecode.localhost\r\n"));
    }

    #[test]
    fn reads_the_view_from_the_body() {
        let (address, _) = serve(format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{BODY}"));
        let view = fetch_from(address, &Dashboard::traefik().host, "/api/widget").unwrap();
        assert_eq!(view.five_hour.percent, Some(42.0));
        assert_eq!(view.weekly.percent, None);
    }

    #[test]
    fn a_status_other_than_200_is_an_error() {
        assert_eq!(parse(b"HTTP/1.1 404 Not Found\r\n\r\nnope").unwrap_err(), "HTTP 404");
        assert_eq!(parse(b"HTTP/1.1 302 Found\r\nLocation: /\r\n\r\n").unwrap_err(), "HTTP 302");
    }

    #[test]
    fn a_body_that_is_not_a_view_is_an_error() {
        assert!(parse(b"HTTP/1.1 200 OK\r\n\r\n<html>").is_err());
        assert!(parse(b"HTTP/1.1 200 OK\r\n\r\n{\"fiveHour\":1}").is_err());
    }

    #[test]
    fn a_truncated_answer_is_an_error() {
        assert!(parse(b"HTTP/1.1 200 OK\r\n").is_err());
        assert!(parse(b"").is_err());
    }

    fn dashboard(address: SocketAddr, host: &str) -> Dashboard {
        Dashboard {
            host: host.to_owned(),
            port: address.port(),
        }
    }

    fn refused() -> SocketAddr {
        TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap().local_addr().unwrap()
    }

    const OK: &str = "HTTP/1.0 200 OK\r\n\r\n";

    #[test]
    fn falls_back_to_the_second_dashboard_with_its_own_host() {
        let (up, handle) = serve(format!("{OK}{BODY}"));
        let (first, second) = (dashboard(refused(), "first"), dashboard(up, "second:1"));
        let (index, view) = fetch_first(&[first, second], 0).unwrap();
        assert_eq!(index, 1);
        assert_eq!(view.five_hour.percent, Some(42.0));
        assert!(handle.join().unwrap().contains("Host: second:1\r\n"));
    }

    #[test]
    fn starts_with_the_dashboard_that_answered_last() {
        let (first_up, _) = serve(format!("{OK}{BODY}"));
        let (second_up, _) = serve(format!("{OK}{BODY}"));
        let (first, second) = (dashboard(first_up, "first"), dashboard(second_up, "second"));
        assert_eq!(fetch_first(&[first, second], 1).unwrap().0, 1);
    }

    #[test]
    fn reports_every_failure_when_none_answers() {
        let (first, second) = (dashboard(refused(), "first"), dashboard(refused(), "second"));
        let error = fetch_first(&[first, second], 0).err().unwrap();
        assert!(error.contains("first:") && error.contains("second:"));
    }

    /// A data dir of its own for one test, holding `server.json` when `content` is given.
    fn data_dir_with(name: &str, content: Option<&str>) -> PathBuf {
        let dir = env::temp_dir().join(format!("cca-widget-fetch-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        if let Some(content) = content {
            fs::write(dir.join("server.json"), content).unwrap();
        }
        dir
    }

    #[test]
    fn finds_the_npm_server_on_the_port_it_recorded() {
        let (up, handle) = serve(format!("{OK}{BODY}"));
        // As `saveServerPort` writes it.
        let dir = data_dir_with("found", Some(&format!("{{\"port\":{}}}\n", up.port())));
        let candidates = candidates(recorded_port(&dir));
        fs::remove_dir_all(&dir).unwrap();
        assert_eq!(candidates.len(), 3);
        // Without Traefik, which may be running on this machine's port 80.
        let (index, view) = fetch_first(&candidates[1..], 0).unwrap();
        assert_eq!(index, 0);
        assert_eq!(view.five_hour.percent, Some(42.0));
        assert!(handle.join().unwrap().contains(&format!("Host: localhost:{}\r\n", up.port())));
        assert_eq!(candidates[1].url(), format!("http://localhost:{}/", up.port()));
    }

    #[test]
    fn tries_the_default_port_after_the_recorded_one() {
        assert_eq!(
            candidates(Some(5000)),
            [Dashboard::traefik(), Dashboard::npm(5000), Dashboard::npm(4747)]
        );
        assert_eq!(candidates(None), [Dashboard::traefik(), Dashboard::npm(4747)]);
        assert_eq!(candidates(Some(4747)), [Dashboard::traefik(), Dashboard::npm(4747)]);
    }

    #[test]
    fn a_missing_or_unusable_record_gives_no_port() {
        let missing = data_dir_with("missing", None);
        assert_eq!(recorded_port(&missing), None);
        fs::remove_dir_all(&missing).unwrap();
        for (name, content) in [
            ("empty", ""),
            ("not-an-object", "5000"),
            ("no-port", "{}"),
            ("text", r#"{"port":"5000"}"#),
            ("address", r#"{"port":"evil.example.com:80"}"#),
            ("zero", r#"{"port":0}"#),
            ("too-large", r#"{"port":65536}"#),
            ("negative", r#"{"port":-1}"#),
            ("fraction", r#"{"port":5000.5}"#),
        ] {
            let dir = data_dir_with(name, Some(content));
            assert_eq!(recorded_port(&dir), None, "{name}");
            fs::remove_dir_all(&dir).unwrap();
        }
    }

    #[test]
    fn the_data_dir_is_the_custom_one_or_the_one_in_the_home_folder() {
        let home = Some(OsString::from(r"C:\Users\me"));
        assert_eq!(
            data_dir(Some(OsString::from(r"D:\data")), home.clone()),
            Some(PathBuf::from(r"D:\data"))
        );
        assert_eq!(
            data_dir(None, home),
            Some(PathBuf::from(r"C:\Users\me\.claude-code-analytics"))
        );
        assert_eq!(data_dir(None, None), None);
    }

    #[test]
    fn a_refused_connection_is_an_error() {
        let address = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap().local_addr().unwrap();
        assert!(fetch_from(address, &Dashboard::traefik().host, "/api/widget").is_err());
    }
}
