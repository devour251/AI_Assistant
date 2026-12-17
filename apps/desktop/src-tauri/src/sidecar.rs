use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use rand::RngCore;
use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendConnectionInfo {
    pub base_url: String,
    pub ws_url: String,
    pub token: String,
    pub port: u16,
    pub pid: Option<u32>,
    pub status: String,
    pub last_error: Option<String>,
}

struct SidecarInner {
    child: Option<Child>,
    port: u16,
    token: String,
    status: String,
    last_error: Option<String>,
}

pub struct SidecarManager {
    inner: Arc<Mutex<SidecarInner>>,
    shutting_down: Arc<AtomicBool>,
}

fn generate_session_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn allocate_free_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Unable to reserve local loopback port: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Unable to read reserved port: {e}"))?
        .port();
    drop(listener);
    Ok(port)
}

fn resolve_backend_dir() -> PathBuf {
    if let Ok(explicit) = std::env::var("ASSISTANT_BACKEND_DIR") {
        return PathBuf::from(explicit);
    }
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
    let candidates = [
        cwd.join("backend"),
        cwd.join("..").join("backend"),
        cwd.join("..").join("..").join("backend"),
        cwd.join("..").join("..").join("..").join("backend"),
    ];
    for candidate in candidates {
        if candidate.join("app").join("main.py").exists() {
            return candidate;
        }
    }
    cwd.join("backend")
}

fn resolve_python_executable(backend_dir: &PathBuf) -> String {
    if let Ok(explicit) = std::env::var("ASSISTANT_PYTHON_EXE") {
        return explicit;
    }
    let venv_win = backend_dir.join(".venv").join("Scripts").join("python.exe");
    if venv_win.exists() {
        return venv_win.to_string_lossy().to_string();
    }
    let venv_unix = backend_dir.join(".venv").join("bin").join("python");
    if venv_unix.exists() {
        return venv_unix.to_string_lossy().to_string();
    }
    if cfg!(windows) {
        "python".to_string()
    } else {
        "python3".to_string()
    }
}

fn probe_health(port: u16, token: &str) -> bool {
    let addr = format!("127.0.0.1:{port}");
    let Ok(mut stream) = TcpStream::connect_timeout(
        &addr.parse().expect("valid loopback addr"),
        Duration::from_millis(500),
    ) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(750)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(750)));
    let req = format!(
        "GET /health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\nConnection: close\r\n\r\n"
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut buf = [0u8; 256];
    match stream.read(&mut buf) {
        Ok(n) if n > 0 => {
            let head = String::from_utf8_lossy(&buf[..n]);
            head.starts_with("HTTP/1.1 200") || head.starts_with("HTTP/1.0 200")
        }
        _ => false,
    }
}

impl SidecarManager {
    pub fn new() -> Result<Self, String> {
        let port = allocate_free_port()?;
        let token = generate_session_token();
        Ok(Self {
            inner: Arc::new(Mutex::new(SidecarInner {
                child: None,
                port,
                token,
                status: "starting".to_string(),
                last_error: None,
            })),
            shutting_down: Arc::new(AtomicBool::new(false)),
        })
    }

    pub fn connection_info(&self) -> BackendConnectionInfo {
        let guard = self.inner.lock().expect("sidecar lock");
        let pid = guard.child.as_ref().map(|c| c.id());
        BackendConnectionInfo {
            base_url: format!("http://127.0.0.1:{}", guard.port),
            ws_url: format!("ws://127.0.0.1:{}/ws", guard.port),
            token: guard.token.clone(),
            port: guard.port,
            pid,
            status: guard.status.clone(),
            last_error: guard.last_error.clone(),
        }
    }

    fn spawn_backend_process(port: u16, token: &str) -> Result<Child, String> {
        let backend_dir = resolve_backend_dir();
        let python_exe = resolve_python_executable(&backend_dir);
        let parent_pid = std::process::id().to_string();

        let mut cmd = Command::new(&python_exe);
        cmd.current_dir(&backend_dir)
            .args([
                "-m",
                "uvicorn",
                "app.main:app",
                "--host",
                "127.0.0.1",
                "--port",
                &port.to_string(),
                "--log-level",
                "warning",
            ])
            .env("ASSISTANT_HOST", "127.0.0.1")
            .env("ASSISTANT_PORT", port.to_string())
            .env("ASSISTANT_AUTH_TOKEN", token)
            .env("ASSISTANT_PARENT_PID", parent_pid)
            .env(
                "ASSISTANT_ALLOWED_ORIGINS",
                "http://localhost:3000,http://127.0.0.1:3000,tauri://localhost,http://tauri.localhost",
            )
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        cmd.spawn()
            .map_err(|e| format!("Failed to start Python backend ({python_exe}): {e}"))
    }

    pub fn start_and_supervise(&self, app: AppHandle) {
        let inner = Arc::clone(&self.inner);
        let shutting_down = Arc::clone(&self.shutting_down);

        thread::spawn(move || {
            let mut restart_attempts = 0u32;
            let mut consecutive_probe_failures = 0u32;

            while !shutting_down.load(Ordering::SeqCst) {
                let (port, token) = {
                    let guard = inner.lock().expect("sidecar lock");
                    (guard.port, guard.token.clone())
                };

                let needs_spawn = {
                    let mut guard = inner.lock().expect("sidecar lock");
                    match guard.child.as_mut() {
                        Some(child) => match child.try_wait() {
                            Ok(None) => false,
                            Ok(Some(code)) => {
                                guard.child = None;
                                guard.status = "restarting".to_string();
                                guard.last_error = Some(format!(
                                    "Background Python service exited unexpectedly ({code})."
                                ));
                                true
                            }
                            Err(err) => {
                                guard.child = None;
                                guard.status = "error".to_string();
                                guard.last_error = Some(format!("Sidecar check failed: {err}"));
                                true
                            }
                        },
                        None => true,
                    }
                };

                if needs_spawn {
                    if restart_attempts >= 5 {
                        if let Ok(mut guard) = inner.lock() {
                            guard.status = "failed".to_string();
                            guard.last_error = Some(
                                "Background service stopped after 5 restart attempts. Check Python setup.".to_string(),
                            );
                        }
                        let _ = app.emit("assistant://backend-status", "failed");
                        break;
                    }

                    match Self::spawn_backend_process(port, &token) {
                        Ok(child) => {
                            if let Ok(mut guard) = inner.lock() {
                                guard.child = Some(child);
                                guard.status = "starting".to_string();
                                guard.last_error = None;
                            }
                            // Wait briefly for FastAPI /health readiness
                            let mut ready = false;
                            for _ in 0..20 {
                                if shutting_down.load(Ordering::SeqCst) {
                                    break;
                                }
                                if probe_health(port, &token) {
                                    ready = true;
                                    break;
                                }
                                thread::sleep(Duration::from_millis(250));
                            }
                            if ready {
                                restart_attempts = 0;
                                consecutive_probe_failures = 0;
                                if let Ok(mut guard) = inner.lock() {
                                    guard.status = "running".to_string();
                                }
                                let _ = app.emit("assistant://backend-status", "running");
                            } else {
                                restart_attempts += 1;
                                if let Ok(mut guard) = inner.lock() {
                                    if let Some(mut stale) = guard.child.take() {
                                        let _ = stale.kill();
                                        let _ = stale.wait();
                                    }
                                    guard.status = "restarting".to_string();
                                    guard.last_error = Some(
                                        "Background service did not pass startup health check; restarting.".to_string(),
                                    );
                                }
                                let _ = app.emit("assistant://backend-status", "restarting");
                            }
                        }
                        Err(err) => {
                            restart_attempts += 1;
                            if let Ok(mut guard) = inner.lock() {
                                guard.status = "error".to_string();
                                guard.last_error = Some(err);
                            }
                            let _ = app.emit("assistant://backend-status", "error");
                            thread::sleep(Duration::from_secs(2));
                        }
                    }
                } else if probe_health(port, &token) {
                    consecutive_probe_failures = 0;
                    if let Ok(mut guard) = inner.lock() {
                        if guard.status != "running" {
                            guard.status = "running".to_string();
                            let _ = app.emit("assistant://backend-status", "running");
                        }
                    }
                } else {
                    consecutive_probe_failures += 1;
                    if consecutive_probe_failures >= 3 {
                        consecutive_probe_failures = 0;
                        restart_attempts += 1;
                        if let Ok(mut guard) = inner.lock() {
                            if let Some(mut hung) = guard.child.take() {
                                let _ = hung.kill();
                                let _ = hung.wait();
                            }
                            guard.status = "restarting".to_string();
                            guard.last_error = Some(
                                "Background service stopped responding to health checks; restarting.".to_string(),
                            );
                        }
                        let _ = app.emit("assistant://backend-status", "restarting");
                    }
                }

                thread::sleep(Duration::from_secs(2));
            }
        });
    }

    pub fn shutdown(&self) {
        self.shutting_down.store(true, Ordering::SeqCst);
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(mut child) = guard.child.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
            guard.status = "stopped".to_string();
        }
    }
}

#[tauri::command]
pub fn get_backend_connection(
    sidecar: tauri::State<'_, SidecarManager>,
) -> BackendConnectionInfo {
    sidecar.connection_info()
}
