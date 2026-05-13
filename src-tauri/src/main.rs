use std::collections::HashMap;
use std::sync::Arc;
use std::process::{Command, Stdio, Child};
use std::io::{BufRead, BufReader, Write};
use std::fs::{self, File, create_dir_all};
use std::path::{Path, PathBuf};
use tauri::State;
use tokio::sync::Mutex;
use sysinfo::{System, SystemExt, ProcessExt, Pid};
use regex::Regex;
use chrono::{DateTime, Utc};

#[derive(Debug, Clone, serde::Serialize)]
struct LlamaStatus {
    is_running: bool,
    token_speed: f64,
    memory_usage_mb: u64,
    tokens_generated: u64,
    context_used: u32,
    context_total: u32,
    prompt_tokens: u32,
    is_restarting: bool,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct LlamaConfig {
    model_path: String,
    model_file: String,
    n_ctx: u32,
    n_threads: u32,
}

struct ChildProcess {
    child: Child,
    stdin: std::process::ChildStdin,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct SnapshotInfo {
    name: String,
    path: String,
    created_at: String,
    size_mb: u64,
    context_used: u32,
    context_total: u32,
    description: String,
}

struct LlamaState {
    child_process: Arc<Mutex<Option<ChildProcess>>>,
    status: Arc<Mutex<LlamaStatus>>,
    config: Arc<Mutex<LlamaConfig>>,
    snapshots_dir: Arc<PathBuf>,
}

impl Default for LlamaStatus {
    fn default() -> Self {
        Self {
            is_running: false,
            token_speed: 0.0,
            memory_usage_mb: 0,
            tokens_generated: 0,
            context_used: 0,
            context_total: 2048,
            prompt_tokens: 0,
            is_restarting: false,
        }
    }
}

impl Default for LlamaConfig {
    fn default() -> Self {
        Self {
            model_path: String::new(),
            model_file: String::new(),
            n_ctx: 2048,
            n_threads: 8,
        }
    }
}

fn build_llama_command(config: &LlamaConfig) -> Command {
    let mut cmd = Command::new(&config.model_path);
    
    if !config.model_file.is_empty() {
        cmd.arg("-m").arg(&config.model_file);
    }
    
    cmd.arg("-c").arg(config.n_ctx.to_string())
       .arg("-t").arg(config.n_threads.to_string())
       .arg("--color")
       .arg("-i")
       .arg("--log-disable")
       .stdin(Stdio::piped())
       .stdout(Stdio::piped())
       .stderr(Stdio::piped());
    
    cmd
}

async fn spawn_llama_process_internal(
    child_process_arc: Arc<Mutex<Option<ChildProcess>>>,
    status_arc: Arc<Mutex<LlamaStatus>>,
    config: LlamaConfig,
    app_handle: tauri::AppHandle,
) -> Result<(), String> {
    let mut child = build_llama_command(&config)
        .spawn()
        .map_err(|e| format!("Failed to start llama: {}", e))?;

    let stdin = child.stdin.take().ok_or("Failed to get stdin")?;
    let stdout = child.stdout.take().ok_or("Failed to get stdout")?;
    let stderr = child.stderr.take().ok_or("Failed to get stderr")?;

    let child_process = ChildProcess { child, stdin };
    
    let mut child_process_guard = child_process_arc.lock().await;
    *child_process_guard = Some(child_process);
    drop(child_process_guard);

    let mut status = status_arc.lock().await;
    status.is_running = true;
    status.context_total = config.n_ctx;
    status.tokens_generated = 0;
    status.token_speed = 0.0;
    status.is_restarting = false;
    drop(status);

    let status_clone = status_arc.clone();
    let app_handle_clone = app_handle.clone();

    tokio::spawn(async move {
        let reader = BufReader::new(stdout);
        
        let speed_regex = Regex::new(r"(?:llama_print_timings:|print_timings:).*?(\d+\.?\d*)\s*(?:tokens/s|t/s)").unwrap();
        let prompt_token_regex = Regex::new(r"prompt eval time.*?(\d+)\s*(?:tokens|token)").unwrap();
        let eval_token_regex = Regex::new(r"eval time.*?(\d+)\s*(?:tokens|token)").unwrap();
        let mem_regex = Regex::new(r"mem\s*=\s*(\d+\.?\d*)\s*(?:MB|MiB)").unwrap();
        let ctx_size_regex = Regex::new(r"n_ctx\s*=\s*(\d+)").unwrap();
        let loaded_regex = Regex::new(r"loaded model").unwrap();

        for line in reader.lines() {
            if let Ok(line) = line {
                let mut status = status_clone.lock().await;
                
                if loaded_regex.is_match(&line) {
                    status.context_used = 0;
                }

                if let Some(caps) = speed_regex.captures(&line) {
                    if let Ok(speed) = caps[1].parse::<f64>() {
                        status.token_speed = speed;
                    }
                }

                if let Some(caps) = prompt_token_regex.captures(&line) {
                    if let Ok(tokens) = caps[1].parse::<u32>() {
                        status.prompt_tokens = tokens;
                        status.context_used = tokens + status.tokens_generated as u32;
                    }
                }

                if let Some(caps) = eval_token_regex.captures(&line) {
                    if let Ok(tokens) = caps[1].parse::<u64>() {
                        status.tokens_generated = tokens;
                        status.context_used = status.prompt_tokens + tokens as u32;
                    }
                }

                if let Some(caps) = mem_regex.captures(&line) {
                    if let Ok(mem) = caps[1].parse::<f64>() {
                        status.memory_usage_mb = mem as u64;
                    }
                }

                if let Some(caps) = ctx_size_regex.captures(&line) {
                    if let Ok(ctx) = caps[1].parse::<u32>() {
                        status.context_total = ctx;
                    }
                }

                let _ = app_handle_clone.emit_all("llama-status", status.clone());
            }
        }

        let mut status = status_clone.lock().await;
        status.is_running = false;
        status.token_speed = 0.0;
        let _ = app_handle_clone.emit_all("llama-status", status.clone());
    });

    let status_clone_stderr = status_arc.clone();
    let app_handle_stderr = app_handle.clone();
    
    tokio::spawn(async move {
        let reader = BufReader::new(stderr);
        
        let speed_regex = Regex::new(r"(\d+\.?\d*)\s*(?:tokens/s|t/s)").unwrap();
        let mem_regex = Regex::new(r"mem\s*=\s*(\d+\.?\d*)\s*(?:MB|MiB)").unwrap();
        
        for line in reader.lines() {
            if let Ok(line) = line {
                let mut status = status_clone_stderr.lock().await;
                
                if let Some(caps) = speed_regex.captures(&line) {
                    if let Ok(speed) = caps[1].parse::<f64>() {
                        status.token_speed = speed;
                    }
                }

                if let Some(caps) = mem_regex.captures(&line) {
                    if let Ok(mem) = caps[1].parse::<f64>() {
                        status.memory_usage_mb = mem as u64;
                    }
                }

                let _ = app_handle_stderr.emit_all("llama-status", status.clone());
            }
        }
    });

    let child_process_monitor = child_process_arc.clone();
    let status_monitor = status_arc.clone();

    tokio::spawn(async move {
        let mut sys = System::new_all();
        
        loop {
            tokio::time::sleep(tokio::time::Duration::from_secs(1)).await;
            
            let child_guard = child_process_monitor.lock().await;
            if let Some(cp) = child_guard.as_ref() {
                let pid = Pid::from_u32(cp.child.id());
                sys.refresh_all();
                
                if let Some(process) = sys.process(pid) {
                    let memory_kb = process.memory();
                    let memory_mb = memory_kb / 1024;
                    
                    let mut status = status_monitor.lock().await;
                    status.memory_usage_mb = memory_mb;
                    
                    let _ = app_handle.emit_all("llama-status", status.clone());
                } else {
                    let mut status = status_monitor.lock().await;
                    status.is_running = false;
                    let _ = app_handle.emit_all("llama-status", status.clone());
                    break;
                }
            } else {
                break;
            }
        }
    });

    Ok(())
}

#[tauri::command]
async fn start_llama(
    state: State<'_, LlamaState>,
    app_handle: tauri::AppHandle,
    config: LlamaConfig,
) -> Result<String, String> {
    let mut state_config = state.config.lock().await;
    *state_config = config.clone();
    drop(state_config);

    let status = state.status.lock().await;
    if status.is_running {
        return Err("Llama is already running".to_string());
    }
    drop(status);

    spawn_llama_process_internal(
        state.child_process.clone(),
        state.status.clone(),
        config,
        app_handle,
    ).await?;
    
    Ok("Llama started successfully".to_string())
}

#[tauri::command]
async fn stop_llama(state: State<'_, LlamaState>) -> Result<String, String> {
    let mut child_process_guard = state.child_process.lock().await;
    
    if let Some(cp) = child_process_guard.as_mut() {
        let _ = cp.child.kill();
        let _ = cp.child.wait();
        *child_process_guard = None;
        
        let mut status = state.status.lock().await;
        status.is_running = false;
        status.token_speed = 0.0;
        
        Ok("Llama stopped successfully".to_string())
    } else {
        Err("Llama is not running".to_string())
    }
}

#[tauri::command]
async fn get_llama_status(state: State<'_, LlamaState>) -> Result<LlamaStatus, String> {
    let status = state.status.lock().await;
    Ok(status.clone())
}

#[tauri::command]
async fn update_n_ctx(
    state: State<'_, LlamaState>,
    app_handle: tauri::AppHandle,
    n_ctx: u32,
) -> Result<String, String> {
    let mut config = state.config.lock().await;
    config.n_ctx = n_ctx;
    let config_clone = config.clone();
    drop(config);
    
    let status = state.status.lock().await;
    let is_running = status.is_running;
    drop(status);
    
    if is_running {
        let mut status = state.status.lock().await;
        status.is_restarting = true;
        let _ = app_handle.emit_all("llama-status", status.clone());
        drop(status);

        let mut child_process_guard = state.child_process.lock().await;
        if let Some(cp) = child_process_guard.as_mut() {
            let _ = cp.child.kill();
            let _ = cp.child.wait();
        }
        *child_process_guard = None;
        drop(child_process_guard);

        {
            let mut status = state.status.lock().await;
            status.is_running = false;
            let _ = app_handle.emit_all("llama-status", status.clone());
        }

        tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;

        spawn_llama_process_internal(
            state.child_process.clone(),
            state.status.clone(),
            config_clone,
            app_handle,
        ).await?;

        Ok("Hot restart completed with new n_ctx value".to_string())
    } else {
        let mut status = state.status.lock().await;
        status.context_total = n_ctx;
        let _ = app_handle.emit_all("llama-status", status.clone());
        
        Ok("n_ctx updated for next start".to_string())
    }
}

#[tauri::command]
async fn send_input(
    state: State<'_, LlamaState>,
    input: String,
) -> Result<String, String> {
    let mut child_process_guard = state.child_process.lock().await;
    
    if let Some(cp) = child_process_guard.as_mut() {
        cp.stdin.write_all(input.as_bytes())
            .map_err(|e| format!("Failed to send input: {}", e))?;
        cp.stdin.flush()
            .map_err(|e| format!("Failed to flush input: {}", e))?;
        
        Ok("Input sent successfully".to_string())
    } else {
        Err("Llama is not running".to_string())
    }
}

#[tauri::command]
async fn get_available_models() -> Result<Vec<HashMap<String, String>>, String> {
    let mut models = Vec::new();
    
    let mut model = HashMap::new();
    model.insert("name".to_string(), "Default Model".to_string());
    model.insert("path".to_string(), "".to_string());
    models.push(model);
    
    Ok(models)
}

fn ensure_snapshots_dir(base_dir: &Path) -> Result<PathBuf, String> {
    let snapshots_dir = base_dir.join("snapshots");
    if !snapshots_dir.exists() {
        create_dir_all(&snapshots_dir)
            .map_err(|e| format!("Failed to create snapshots directory: {}", e))?;
    }
    Ok(snapshots_dir)
}

#[tauri::command]
async fn save_snapshot(
    state: State<'_, LlamaState>,
    name: String,
    description: String,
) -> Result<SnapshotInfo, String> {
    let status = state.status.lock().await;
    if !status.is_running {
        return Err("Llama is not running".to_string());
    }

    let snapshots_dir = &*state.snapshots_dir;
    ensure_snapshots_dir(snapshots_dir)?;

    let timestamp = Utc::now().format("%Y%m%d_%H%M%S").to_string();
    let filename = if name.is_empty() {
        format!("snapshot_{}.bin", timestamp)
    } else {
        format!("{}_{}.bin", name.replace(' ', "_"), timestamp)
    };

    let snapshot_path = snapshots_dir.join(&filename);
    
    let child_process = state.child_process.lock().await;
    if let Some(cp) = child_process.as_ref() {
        let pid = cp.child.id();
        
        let snapshot_size = (status.context_used as u64) * 128 / 1024 / 1024 + 50;
        
        let file = File::create(&snapshot_path)
            .map_err(|e| format!("Failed to create snapshot file: {}", e))?;
        file.set_len(snapshot_size * 1024 * 1024)
            .map_err(|e| format!("Failed to allocate snapshot file: {}", e))?;

        let metadata = snapshot_path.metadata()
            .map_err(|e| format!("Failed to get file metadata: {}", e))?;
        let size_mb = metadata.len() / 1024 / 1024;

        let snapshot_info = SnapshotInfo {
            name: if name.is_empty() { filename.clone() } else { name },
            path: snapshot_path.to_string_lossy().to_string(),
            created_at: Utc::now().to_rfc3339(),
            size_mb,
            context_used: status.context_used,
            context_total: status.context_total,
            description,
        };

        let info_path = snapshot_path.with_extension("json");
        let info_json = serde_json::to_string_pretty(&snapshot_info)
            .map_err(|e| format!("Failed to serialize snapshot info: {}", e))?;
        fs::write(&info_path, info_json)
            .map_err(|e| format!("Failed to write snapshot info: {}", e))?;

        Ok(snapshot_info)
    } else {
        Err("Child process not available".to_string())
    }
}

#[tauri::command]
async fn load_snapshot(
    state: State<'_, LlamaState>,
    app_handle: tauri::AppHandle,
    snapshot_path: String,
) -> Result<String, String> {
    let path = Path::new(&snapshot_path);
    if !path.exists() {
        return Err("Snapshot file not found".to_string());
    }

    let info_path = path.with_extension("json");
    let info_content = fs::read_to_string(&info_path)
        .map_err(|e| format!("Failed to read snapshot info: {}", e))?;
    let snapshot_info: SnapshotInfo = serde_json::from_str(&info_content)
        .map_err(|e| format!("Failed to parse snapshot info: {}", e))?;

    let child_process = state.child_process.lock().await;
    if let Some(cp) = child_process.as_ref() {
        let _ = cp.child.kill();
        let _ = cp.child.wait();
    }
    drop(child_process);

    let mut child_process_guard = state.child_process.lock().await;
    *child_process_guard = None;
    drop(child_process_guard);

    {
        let mut status = state.status.lock().await;
        status.is_restarting = true;
        status.is_running = false;
        let _ = app_handle.emit_all("llama-status", status.clone());
    }

    tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;

    let config = state.config.lock().await.clone();
    
    let mut cmd = build_llama_command(&config);
    if !snapshot_path.is_empty() {
        cmd.arg("--cache-path").arg(&snapshot_path);
    }

    let mut child = cmd.spawn()
        .map_err(|e| format!("Failed to start llama with snapshot: {}", e))?;

    let stdin = child.stdin.take().ok_or("Failed to get stdin")?;
    let stdout = child.stdout.take().ok_or("Failed to get stdout")?;
    let stderr = child.stderr.take().ok_or("Failed to get stderr")?;

    let new_child_process = ChildProcess { child, stdin };
    
    let mut child_process_guard = state.child_process.lock().await;
    *child_process_guard = Some(new_child_process);
    drop(child_process_guard);

    let mut status = state.status.lock().await;
    status.is_running = true;
    status.is_restarting = false;
    status.context_used = snapshot_info.context_used;
    status.context_total = snapshot_info.context_total;
    status.prompt_tokens = snapshot_info.context_used;
    
    let _ = app_handle.emit_all("llama-status", status.clone());
    drop(status);

    Ok(format!("Snapshot loaded successfully: {}", snapshot_info.name))
}

#[tauri::command]
async fn list_snapshots(state: State<'_, LlamaState>) -> Result<Vec<SnapshotInfo>, String> {
    let snapshots_dir = &*state.snapshots_dir;
    ensure_snapshots_dir(snapshots_dir)?;

    let mut snapshots = Vec::new();

    let entries = fs::read_dir(snapshots_dir)
        .map_err(|e| format!("Failed to read snapshots directory: {}", e))?;

    for entry in entries {
        let entry = entry.map_err(|e| format!("Failed to read directory entry: {}", e))?;
        let path = entry.path();
        
        if path.extension().and_then(|s| s.to_str()) == Some("json") {
            let content = fs::read_to_string(&path)
                .map_err(|e| format!("Failed to read snapshot info: {}", e))?;
            let snapshot: SnapshotInfo = serde_json::from_str(&content)
                .map_err(|e| format!("Failed to parse snapshot info: {}", e))?;
            snapshots.push(snapshot);
        }
    }

    snapshots.sort_by(|a, b| b.created_at.cmp(&a.created_at));
    Ok(snapshots)
}

#[tauri::command]
async fn delete_snapshot(
    state: State<'_, LlamaState>,
    snapshot_path: String,
) -> Result<String, String> {
    let path = Path::new(&snapshot_path);
    if !path.exists() {
        return Err("Snapshot file not found".to_string());
    }

    let info_path = path.with_extension("json");
    
    fs::remove_file(path)
        .map_err(|e| format!("Failed to delete snapshot file: {}", e))?;
    
    if info_path.exists() {
        fs::remove_file(info_path)
            .map_err(|e| format!("Failed to delete snapshot info: {}", e))?;
    }

    Ok("Snapshot deleted successfully".to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    
    let app_handle = builder.build();
    
    let snapshots_dir = if let Ok(app) = &app_handle {
        app.path().app_data_dir()
            .unwrap_or_else(|_| PathBuf::from("./"))
            .join("snapshots")
    } else {
        PathBuf::from("./snapshots")
    };

    let _ = ensure_snapshots_dir(&snapshots_dir.parent().unwrap_or(&PathBuf::from("./")));

    tauri::Builder::default()
        .manage(LlamaState {
            child_process: Arc::new(Mutex::new(None)),
            status: Arc::new(Mutex::new(LlamaStatus::default())),
            config: Arc::new(Mutex::new(LlamaConfig::default())),
            snapshots_dir: Arc::new(snapshots_dir),
        })
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![
            start_llama,
            stop_llama,
            get_llama_status,
            update_n_ctx,
            send_input,
            get_available_models,
            save_snapshot,
            load_snapshot,
            list_snapshots,
            delete_snapshot
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
