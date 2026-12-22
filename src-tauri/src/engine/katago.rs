use crate::engine::hardware::probe_hardware;
use crate::platform::job_object::EngineJobGuard;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{ChildStdin, Command};
use tokio::sync::{oneshot, Mutex};

const EMBEDDED_DEFAULT_CFG: &str = include_str!("../../config/kata_desktop.cfg");
const CHOICE_FILE: &str = "engine.choice";
const RULE_FILE: &str = "engine.rule";
const BACKEND_FILE: &str = "engine.backend";
const CUSTOM_MODELS_FILE: &str = "custom_models.json";
const CFG_FILE: &str = "kata_desktop.cfg";
const DIAG_MAX_BYTES: u64 = 8 * 1024 * 1024;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomModelEntry {
    pub id: String,
    pub name: String,
    pub rule_scope: String, // "all" | "renju" | "freestyle" | "standard"
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KataModelInfo {
    pub id: String,
    pub name: String,
    pub tier: String, // "full" | "fast" | "custom"
    pub rule_scope: String,
    pub path: String,
    pub size_bytes: u64,
    pub builtin: bool,
    pub exists: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KataProbeResult {
    pub available: bool,
    pub payload_ready: bool,
    pub abi: String,
    pub cores: usize,
    pub binary_path: String,
    pub profile: String,
    pub active_binary: String,
    pub zz_available: bool,
    pub dotprod_capable: bool,
    pub zz_requires_dotprod: bool,
    pub rule: String,
    pub freestyle_available: bool,
    pub backend: String,
    pub active_backend: String,
    pub opencl_available: bool,
    pub cpu_available: bool,
    pub opencl_tuned: bool,
    pub gpu_name: String,
    pub active_model_name: String,
    pub active_model_path: String,
    pub work_dir: String,
    pub models: Vec<KataModelInfo>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KataStartResult {
    pub running: bool,
    pub spawned: bool,
    pub backend: String,
    pub model_name: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct KataStdoutEvent {
    line: String,
    stream: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct KataExitEvent {
    code: i32,
}

struct RunningProcess {
    stdin: Arc<Mutex<Option<ChildStdin>>>,
    kill_tx: Option<oneshot::Sender<()>>,
    generation: u64,
}

pub struct KataGoState {
    inner: Arc<Mutex<KataGoInner>>,
    generation: Arc<AtomicU64>,
    job_guard: Option<EngineJobGuard>,
}

struct KataGoInner {
    running: Option<RunningProcess>,
}

impl KataGoState {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(KataGoInner { running: None })),
            generation: Arc::new(AtomicU64::new(0)),
            job_guard: EngineJobGuard::new(),
        }
    }
}

fn resolve_engine_root(app: &AppHandle) -> PathBuf {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(res_dir) = app.path().resource_dir() {
        candidates.push(res_dir.join("engines").join("katago"));
        candidates.push(res_dir.join("resources").join("engines").join("katago"));
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("engines").join("katago"));
            candidates.push(dir.join("resources").join("engines").join("katago"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("src-tauri").join("resources").join("engines").join("katago"));
        candidates.push(cwd.join("resources").join("engines").join("katago"));
    }
    candidates.push(
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("resources")
            .join("engines")
            .join("katago"),
    );

    for c in &candidates {
        if c.join("opencl").is_dir() || c.join("cpu").is_dir() || c.join("models").is_dir() {
            return c.clone();
        }
    }
    candidates.into_iter().next().unwrap_or_else(|| PathBuf::from("."))
}

fn resolve_work_dir(app: &AppHandle) -> PathBuf {
    if let Ok(dir) = app.path().app_local_data_dir() {
        return dir.join("katago");
    }
    std::env::temp_dir().join("banbu-gomoku-desktop").join("katago")
}

fn set_cfg_key(source: &str, key: &str, value: &str) -> String {
    let mut replaced = false;
    let mut lines: Vec<String> = source
        .lines()
        .map(|line| {
            let trimmed = line.trim_start();
            if let Some(rest) = trimmed.strip_prefix(key) {
                if rest.trim_start().starts_with('=') {
                    replaced = true;
                    return format!("{key} = {value}");
                }
            }
            line.to_string()
        })
        .collect();
    if !replaced {
        lines.push(format!("{key} = {value}"));
    }
    let mut out = lines.join("\n");
    if !out.ends_with('\n') {
        out.push('\n');
    }
    out
}

fn adapt_default_cfg(raw: &str, active_backend: &str) -> String {
    let hw = probe_hardware();
    let (threads, cache_power, batch) = if active_backend == "opencl" {
        (hw.recommended_threads, hw.recommended_cache_power, 64)
    } else {
        (hw.recommended_threads.min(16), hw.recommended_cache_power.min(20), 16)
    };
    let mut out = set_cfg_key(raw, "numSearchThreads", &threads.to_string());
    out = set_cfg_key(&out, "nnCacheSizePowerOfTwo", &cache_power.to_string());
    out = set_cfg_key(&out, "nnMaxBatchSize", &batch.to_string());
    out
}

fn has_opencl_tuning_cache(work_dir: &Path) -> bool {
    let dir = work_dir.join("KataGoData").join("opencltuning");
    let Ok(entries) = fs::read_dir(dir) else {
        return false;
    };
    entries
        .flatten()
        .any(|entry| entry.path().is_file() && entry.metadata().map(|m| m.len() > 0).unwrap_or(false))
}

fn seed_bundled_opencl_tuning(root: &Path, work_dir: &Path) {
    let dest = work_dir.join("KataGoData").join("opencltuning");
    if has_opencl_tuning_cache(work_dir) {
        return;
    }
    let src = root.join("opencl").join("KataGoData").join("opencltuning");
    let Ok(entries) = fs::read_dir(src) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() {
            if let Some(name) = path.file_name() {
                let _ = fs::copy(&path, dest.join(name));
            }
        }
    }
}

fn ensure_work_dir_ready(app: &AppHandle) -> Result<PathBuf, String> {
    let work_dir = resolve_work_dir(app);
    fs::create_dir_all(&work_dir).map_err(|e| format!("创建引擎工作目录失败: {e}"))?;
    fs::create_dir_all(work_dir.join("gtp_logs"))
        .map_err(|e| format!("创建日志目录失败: {e}"))?;
    fs::create_dir_all(work_dir.join("KataGoData").join("opencltuning"))
        .map_err(|e| format!("创建调优缓存目录失败: {e}"))?;

    let root = resolve_engine_root(app);
    seed_bundled_opencl_tuning(&root, &work_dir);

    let cfg_path = work_dir.join(CFG_FILE);
    if !cfg_path.is_file() {
        let template_path = root.join(CFG_FILE);
        let content = fs::read_to_string(&template_path)
            .unwrap_or_else(|_| EMBEDDED_DEFAULT_CFG.to_string());
        let requested_backend = read_trimmed(&work_dir.join(BACKEND_FILE))
            .map(|s| normalize_backend(&s))
            .unwrap_or_else(|| "auto".to_string());
        let (active_backend, _) = resolve_active_backend(&root, &requested_backend);
        let adapted = adapt_default_cfg(&content, active_backend);
        fs::write(&cfg_path, adapted).map_err(|e| format!("写入 kata_desktop.cfg 失败: {e}"))?;
    }
    Ok(work_dir)
}

pub fn prewarm_work_dir(app: &AppHandle) -> Result<(), String> {
    ensure_work_dir_ready(app).map(|_| ())
}

fn read_trimmed(path: &Path) -> Option<String> {
    fs::read_to_string(path)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn normalize_rule(rule: &str) -> String {
    match rule.trim().to_ascii_lowercase().as_str() {
        "freestyle" => "freestyle".to_string(),
        "standard" => "standard".to_string(),
        _ => "renju".to_string(),
    }
}

fn normalize_backend(backend: &str) -> String {
    match backend.trim().to_ascii_lowercase().as_str() {
        "opencl" => "opencl".to_string(),
        "cpu" => "cpu".to_string(),
        _ => "auto".to_string(),
    }
}

fn opencl_binary_path(root: &Path) -> Option<PathBuf> {
    let p = root.join("opencl").join("katago-opencl.exe");
    p.is_file().then_some(p)
}

fn cpu_binary_path(root: &Path) -> Option<PathBuf> {
    let p = root.join("cpu").join("katago-cpu.exe");
    p.is_file().then_some(p)
}

fn load_custom_models(work_dir: &Path) -> Vec<CustomModelEntry> {
    let path = work_dir.join(CUSTOM_MODELS_FILE);
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    serde_json::from_str::<Vec<CustomModelEntry>>(&raw).unwrap_or_default()
}

fn save_custom_models(work_dir: &Path, entries: &[CustomModelEntry]) -> Result<(), String> {
    let path = work_dir.join(CUSTOM_MODELS_FILE);
    let json = serde_json::to_string_pretty(entries).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| format!("保存自定义模型列表失败: {e}"))
}

fn discover_builtin_models(root: &Path) -> Vec<KataModelInfo> {
    let models_dir = root.join("models");
    let specs = [
        ("full-renju", "满血连珠大网 b28c512 (zhizi_renju28b_s1600)", "full", "renju", "zhizi_renju28b_s1600.bin.gz"),
        ("full-freestyle", "满血无禁大网 b18c384 (tworule_20x_b18)", "full", "freestyle", "tworule_20x_b18.bin.gz"),
        ("full-standard", "满血标准大网 b18c384 (tworule_20x_b18)", "full", "standard", "tworule_20x_b18.bin.gz"),
        ("fast-renju", "极速连珠小网 b10c128", "fast", "renju", "b10_renju15x.bin.gz"),
        ("fast-freestyle", "极速无禁小网 b10c128", "fast", "freestyle", "b10_freestyle15x.bin.gz"),
        ("fast-standard", "极速标准小网 b10c128", "fast", "standard", "b10_standard15x.bin.gz"),
    ];
    let mut list = Vec::new();
    for (id, name, tier, rule_scope, file) in specs {
        let p = models_dir.join(file);
        if p.is_file() {
            let size_bytes = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
            list.push(KataModelInfo {
                id: id.to_string(),
                name: name.to_string(),
                tier: tier.to_string(),
                rule_scope: rule_scope.to_string(),
                path: p.to_string_lossy().to_string(),
                size_bytes,
                builtin: true,
                exists: true,
            });
        }
    }
    list
}

fn collect_all_models(root: &Path, work_dir: &Path) -> Vec<KataModelInfo> {
    let mut models = discover_builtin_models(root);
    for custom in load_custom_models(work_dir) {
        let p = PathBuf::from(&custom.path);
        let exists = p.is_file();
        let size_bytes = fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
        models.push(KataModelInfo {
            id: format!("custom:{}", custom.id),
            name: custom.name,
            tier: "custom".to_string(),
            rule_scope: custom.rule_scope,
            path: custom.path,
            size_bytes,
            builtin: false,
            exists,
        });
    }
    models
}

fn select_model_for(models: &[KataModelInfo], profile: &str, rule: &str) -> Option<KataModelInfo> {
    if profile.starts_with("custom:") {
        if let Some(m) = models.iter().find(|m| m.id == profile && m.exists) {
            return Some(m.clone());
        }
    }
    if profile == "zz" {
        // Prefer full model matching the current rule, then full renju fallback, then fast matching rule
        if let Some(m) = models.iter().find(|m| m.tier == "full" && m.rule_scope == rule && m.exists) {
            return Some(m.clone());
        }
        // For standard/freestyle without dedicated b28 net, use fast rule-matched net rather than renju net
        // (renju net severely penalizes black double-three in freestyle/standard!)
        if rule != "renju" {
            if let Some(m) = models.iter().find(|m| m.tier == "fast" && m.rule_scope == rule && m.exists) {
                return Some(m.clone());
            }
        }
        if let Some(m) = models.iter().find(|m| m.tier == "full" && m.exists) {
            return Some(m.clone());
        }
    }
    // "own" or fallback
    models
        .iter()
        .find(|m| m.tier == "fast" && m.rule_scope == rule && m.exists)
        .or_else(|| models.iter().find(|m| m.tier == "fast" && m.exists))
        .or_else(|| models.iter().find(|m| m.exists))
        .cloned()
}

fn resolve_active_backend(root: &Path, requested_backend: &str) -> (&'static str, Option<PathBuf>) {
    let hw = probe_hardware();
    let ocl = opencl_binary_path(root);
    let cpu = cpu_binary_path(root);
    let opencl_viable = ocl.is_some() && hw.opencl_runtime && !hw.gpu_names.is_empty();

    match requested_backend {
        "opencl" if ocl.is_some() => ("opencl", ocl),
        "cpu" if cpu.is_some() => ("cpu", cpu),
        _ => {
            if opencl_viable {
                ("opencl", ocl)
            } else if cpu.is_some() {
                ("cpu", cpu)
            } else if ocl.is_some() {
                ("opencl", ocl)
            } else {
                ("none", None)
            }
        }
    }
}

fn append_diag(work_dir: &Path, text: &str) {
    let diag_dir = work_dir.join("diag");
    let _ = fs::create_dir_all(&diag_dir);
    let file_path = diag_dir.join("kata_desktop.log");
    if let Ok(meta) = fs::metadata(&file_path) {
        if meta.len() > DIAG_MAX_BYTES {
            let _ = fs::write(&file_path, b"");
        }
    }
    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(file_path) {
        let _ = writeln!(file, "{text}");
    }
}

async fn stop_running_process(state: &KataGoState, reason: &str) {
    let old = {
        state.generation.fetch_add(1, Ordering::AcqRel);
        let mut guard = state.inner.lock().await;
        guard.running.take()
    };
    if let Some(mut proc) = old {
        let stdin_arc = Arc::clone(&proc.stdin);
        let mut stdin_guard = stdin_arc.lock().await;
        if let Some(ref mut stdin) = *stdin_guard {
            let _ = stdin.write_all(b"quit\n").await;
            let _ = stdin.flush().await;
        }
        *stdin_guard = None;
        drop(stdin_guard);
        if let Some(tx) = proc.kill_tx.take() {
            let _ = tx.send(());
        }
    }
    let _ = reason;
}

pub async fn shutdown_katago(app: &AppHandle) {
    if let Some(state) = app.try_state::<KataGoState>() {
        stop_running_process(&state, "app-exit").await;
    }
}

fn build_probe(app: &AppHandle) -> KataProbeResult {
    let hw = probe_hardware();
    let root = resolve_engine_root(app);
    let work_dir = ensure_work_dir_ready(app).unwrap_or_else(|_| resolve_work_dir(app));
    let models = collect_all_models(&root, &work_dir);

    let opencl_available = opencl_binary_path(&root).is_some();
    let cpu_available = cpu_binary_path(&root).is_some();
    let opencl_tuned = has_opencl_tuning_cache(&work_dir);
    let zz_available = models.iter().any(|m| m.tier == "full" && m.exists);
    let freestyle_available = models
        .iter()
        .any(|m| (m.rule_scope == "freestyle" || m.rule_scope == "all") && m.exists);

    let requested_backend = read_trimmed(&work_dir.join(BACKEND_FILE))
        .map(|s| normalize_backend(&s))
        .unwrap_or_else(|| "auto".to_string());
    let (active_backend, binary_opt) = resolve_active_backend(&root, &requested_backend);

    let default_profile = if active_backend == "opencl" && opencl_tuned && zz_available {
        "zz"
    } else if models.iter().any(|m| m.tier == "fast" && m.exists) {
        "own"
    } else if zz_available {
        "zz"
    } else {
        "own"
    };
    let raw_profile = read_trimmed(&work_dir.join(CHOICE_FILE))
        .unwrap_or_else(|| default_profile.to_string());
    let profile = if raw_profile == "zz" && zz_available {
        "zz".to_string()
    } else if raw_profile.starts_with("custom:")
        && models.iter().any(|m| m.id == raw_profile && m.exists)
    {
        raw_profile
    } else if raw_profile == "own" {
        "own".to_string()
    } else {
        default_profile.to_string()
    };

    let rule = read_trimmed(&work_dir.join(RULE_FILE))
        .map(|r| normalize_rule(&r))
        .unwrap_or_else(|| "renju".to_string());

    let selected_model = select_model_for(&models, &profile, &rule);
    let binary_path = binary_opt
        .as_ref()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();
    let active_binary = binary_opt
        .as_ref()
        .and_then(|p| p.file_name())
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();

    let payload_ready = binary_opt.is_some()
        && work_dir.join(CFG_FILE).is_file()
        && selected_model.as_ref().map(|m| m.exists).unwrap_or(false);

    KataProbeResult {
        available: binary_opt.is_some() && !models.is_empty(),
        payload_ready,
        abi: hw.arch.clone(),
        cores: hw.logical_cores,
        binary_path,
        profile,
        active_binary,
        zz_available,
        dotprod_capable: true,
        zz_requires_dotprod: false,
        rule,
        freestyle_available,
        backend: requested_backend,
        active_backend: active_backend.to_string(),
        opencl_available,
        cpu_available,
        opencl_tuned,
        gpu_name: hw.gpu_names.first().cloned().unwrap_or_default(),
        active_model_name: selected_model.as_ref().map(|m| m.name.clone()).unwrap_or_default(),
        active_model_path: selected_model.as_ref().map(|m| m.path.clone()).unwrap_or_default(),
        work_dir: work_dir.to_string_lossy().to_string(),
        models,
    }
}

#[tauri::command]
pub async fn kata_probe(app: AppHandle) -> Result<KataProbeResult, String> {
    Ok(build_probe(&app))
}

#[tauri::command]
pub async fn kata_prepare(app: AppHandle) -> Result<serde_json::Value, String> {
    let work_dir = ensure_work_dir_ready(&app)?;
    Ok(serde_json::json!({
        "ready": true,
        "dir": work_dir.to_string_lossy().to_string(),
    }))
}

#[tauri::command]
pub async fn kata_set_profile(app: AppHandle, profile: String) -> Result<serde_json::Value, String> {
    let work_dir = ensure_work_dir_ready(&app)?;
    let trimmed = profile.trim();
    let normalized = if trimmed == "zz" || trimmed == "own" || trimmed.starts_with("custom:") {
        trimmed.to_string()
    } else {
        "own".to_string()
    };
    fs::write(work_dir.join(CHOICE_FILE), normalized.as_bytes())
        .map_err(|e| format!("写入引擎档位失败: {e}"))?;
    Ok(serde_json::json!({ "profile": normalized }))
}

#[tauri::command]
pub async fn kata_set_rule(app: AppHandle, rule: String) -> Result<serde_json::Value, String> {
    let work_dir = ensure_work_dir_ready(&app)?;
    let normalized = normalize_rule(&rule);
    fs::write(work_dir.join(RULE_FILE), normalized.as_bytes())
        .map_err(|e| format!("写入规则配置失败: {e}"))?;
    Ok(serde_json::json!({ "rule": normalized }))
}

#[tauri::command]
pub async fn kata_set_backend(app: AppHandle, backend: String) -> Result<serde_json::Value, String> {
    let work_dir = ensure_work_dir_ready(&app)?;
    let normalized = normalize_backend(&backend);
    fs::write(work_dir.join(BACKEND_FILE), normalized.as_bytes())
        .map_err(|e| format!("写入计算后端失败: {e}"))?;
    Ok(serde_json::json!({ "backend": normalized }))
}

#[tauri::command]
pub async fn kata_read_cfg(app: AppHandle) -> Result<String, String> {
    let work_dir = ensure_work_dir_ready(&app)?;
    fs::read_to_string(work_dir.join(CFG_FILE))
        .map_err(|e| format!("读取 kata_desktop.cfg 失败: {e}"))
}

#[tauri::command]
pub async fn kata_write_cfg(app: AppHandle, content: String) -> Result<(), String> {
    let work_dir = ensure_work_dir_ready(&app)?;
    fs::write(work_dir.join(CFG_FILE), content.as_bytes())
        .map_err(|e| format!("保存 kata_desktop.cfg 失败: {e}"))
}

#[tauri::command]
pub async fn kata_list_models(app: AppHandle) -> Result<Vec<KataModelInfo>, String> {
    let root = resolve_engine_root(&app);
    let work_dir = ensure_work_dir_ready(&app)?;
    Ok(collect_all_models(&root, &work_dir))
}

#[tauri::command]
pub async fn kata_import_model(
    app: AppHandle,
    path: String,
    name: Option<String>,
    rule_scope: Option<String>,
) -> Result<CustomModelEntry, String> {
    let work_dir = ensure_work_dir_ready(&app)?;
    let src = PathBuf::from(&path);
    if !src.is_file() {
        return Err("所选模型文件不存在".to_string());
    }
    let ext_ok = path.to_ascii_lowercase().ends_with(".bin.gz")
        || path.to_ascii_lowercase().ends_with(".bin")
        || path.to_ascii_lowercase().ends_with(".txt.gz");
    if !ext_ok {
        return Err("仅支持 KataGo 权重文件（.bin.gz / .bin / .txt.gz）".to_string());
    }
    let display_name = name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            src.file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "自定义权重".to_string())
        });
    let scope = match rule_scope.as_deref().unwrap_or("all") {
        "renju" => "renju",
        "freestyle" => "freestyle",
        "standard" => "standard",
        _ => "all",
    }
    .to_string();

    let id = format!(
        "{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(1)
    );
    let entry = CustomModelEntry {
        id: id.clone(),
        name: display_name,
        rule_scope: scope,
        path,
    };
    let mut list = load_custom_models(&work_dir);
    list.retain(|item| item.path != entry.path);
    list.push(entry.clone());
    save_custom_models(&work_dir, &list)?;
    let _ = fs::write(work_dir.join(CHOICE_FILE), format!("custom:{id}").as_bytes());
    Ok(entry)
}

#[tauri::command]
pub async fn kata_remove_model(app: AppHandle, id: String) -> Result<(), String> {
    let work_dir = ensure_work_dir_ready(&app)?;
    let raw_id = id.strip_prefix("custom:").unwrap_or(&id);
    let mut list = load_custom_models(&work_dir);
    list.retain(|item| item.id != raw_id);
    save_custom_models(&work_dir, &list)?;
    if read_trimmed(&work_dir.join(CHOICE_FILE)).as_deref() == Some(&format!("custom:{raw_id}")) {
        let _ = fs::write(work_dir.join(CHOICE_FILE), b"zz");
    }
    Ok(())
}

#[tauri::command]
pub async fn kata_diag(app: AppHandle, text: String) -> Result<(), String> {
    if let Ok(work_dir) = ensure_work_dir_ready(&app) {
        append_diag(&work_dir, &format!("js: {text}"));
    }
    Ok(())
}

async fn start_internal(
    app: AppHandle,
    state: tauri::State<'_, KataGoState>,
    force_profile: Option<&str>,
) -> Result<KataStartResult, String> {
    let work_dir = ensure_work_dir_ready(&app)?;
    if let Some(p) = force_profile {
        let _ = fs::write(work_dir.join(CHOICE_FILE), p.as_bytes());
    }
    let probe = build_probe(&app);
    if !probe.available || probe.binary_path.is_empty() || probe.active_model_path.is_empty() {
        return Err("未检测到桌面端 KataGo 引擎或内置模型文件，请先运行资产准备脚本或检查安装完整性".to_string());
    }

    let mut guard = state.inner.lock().await;
    if let Some(ref existing) = guard.running {
        let stdin_alive = existing.stdin.lock().await.is_some();
        if stdin_alive {
            return Ok(KataStartResult {
                running: true,
                spawned: false,
                backend: probe.active_backend,
                model_name: probe.active_model_name,
            });
        }
        guard.running = None;
    }

    let generation = state.generation.fetch_add(1, Ordering::AcqRel) + 1;

    let binary = PathBuf::from(&probe.binary_path);
    let binary_dir = binary.parent().map(Path::to_path_buf).unwrap_or_else(|| work_dir.clone());
    let cfg_path = work_dir.join(CFG_FILE);
    let home_data_dir = work_dir
        .join("KataGoData")
        .to_string_lossy()
        .replace('\\', "/");
    // Match the first GTP boardsize command so it doesn't rebuild a 19x19 network.
    let mut override_cfg = format!("defaultBoardSize=15,reportAnalysisWinratesAs=SIDETOMOVE,homeDataDir={home_data_dir}");
    if probe.active_backend == "opencl" {
        override_cfg.push_str(",openclUseFP16=auto");
    }

    let mut cmd = Command::new(&binary);
    cmd.arg("gtp")
        .arg("-config")
        .arg(&cfg_path)
        .arg("-override-config")
        .arg(&override_cfg)
        .arg("-model")
        .arg(&probe.active_model_path)
        .current_dir(&work_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    // Prepend binary directory to PATH so sibling DLLs (OpenCL/zlib/MSVC runtime) always resolve
    if let Some(existing_path) = std::env::var_os("PATH") {
        let mut paths = vec![binary_dir];
        paths.extend(std::env::split_paths(&existing_path));
        if let Ok(joined) = std::env::join_paths(paths) {
            cmd.env("PATH", joined);
        }
    }

    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("启动 KataGo 进程失败 ({}): {e}", binary.display()))?;

    if let Some(ref job) = state.job_guard {
        job.assign_child(&child);
    }

    let stdin = Arc::new(Mutex::new(Some(
        child.stdin.take().ok_or("无法打开 KataGo stdin 管道")?,
    )));
    let stdout = child.stdout.take().ok_or("无法打开 KataGo stdout 管道")?;
    let stderr = child.stderr.take().ok_or("无法打开 KataGo stderr 管道")?;
    let (kill_tx, mut kill_rx) = oneshot::channel::<()>();

    guard.running = Some(RunningProcess {
        stdin: Arc::clone(&stdin),
        kill_tx: Some(kill_tx),
        generation,
    });
    let inner_arc = Arc::clone(&state.inner);
    let gen_arc = Arc::clone(&state.generation);
    drop(guard);

    append_diag(
        &work_dir,
        &format!(
            "spawn gen={generation} backend={} bin={} model={}",
            probe.active_backend, probe.binary_path, probe.active_model_path
        ),
    );

    // Stream stdout
    let app_out = app.clone();
    let gen_out = Arc::clone(&gen_arc);
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if gen_out.load(Ordering::Acquire) != generation {
                break;
            }
            let _ = app_out.emit(
                "katago://stdout",
                KataStdoutEvent {
                    line,
                    stream: "stdout".to_string(),
                },
            );
        }
    });

    // Stream stderr (KataGo emits "Loaded model" / "GTP ready" / OpenCL tuning on stderr)
    let app_err = app.clone();
    let gen_err = Arc::clone(&gen_arc);
    let work_err = work_dir.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if gen_err.load(Ordering::Acquire) != generation {
                break;
            }
            if line.contains("GTP ready") || line.contains("Loaded model") || line.contains("Error") || line.contains("Tuning") {
                append_diag(&work_err, &format!("stderr: {line}"));
            }
            let _ = app_err.emit(
                "katago://stdout",
                KataStdoutEvent {
                    line,
                    stream: "stderr".to_string(),
                },
            );
        }
    });

    // Event-driven exit & shutdown watcher (zero polling, zero stdout lock contention)
    let app_exit = app.clone();
    let inner_exit = Arc::clone(&inner_arc);
    let gen_exit = Arc::clone(&gen_arc);
    tokio::spawn(async move {
        let code = tokio::select! {
            status = child.wait() => status.ok().and_then(|s| s.code()).unwrap_or(-1),
            _ = &mut kill_rx => {
                let _ = tokio::time::timeout(std::time::Duration::from_millis(600), child.wait()).await;
                let _ = child.kill().await;
                child.wait().await.ok().and_then(|s| s.code()).unwrap_or(0)
            }
        };
        let mut guard = inner_exit.lock().await;
        if guard.running.as_ref().map(|p| p.generation) == Some(generation) {
            guard.running = None;
        }
        drop(guard);
        if gen_exit.load(Ordering::Acquire) == generation {
            let _ = app_exit.emit("katago://exit", KataExitEvent { code });
        }
    });

    Ok(KataStartResult {
        running: true,
        spawned: true,
        backend: probe.active_backend,
        model_name: probe.active_model_name,
    })
}

#[tauri::command]
pub async fn kata_start(
    app: AppHandle,
    state: tauri::State<'_, KataGoState>,
) -> Result<KataStartResult, String> {
    start_internal(app, state, None).await
}

#[tauri::command]
pub async fn kata_start_zz(
    app: AppHandle,
    state: tauri::State<'_, KataGoState>,
) -> Result<KataStartResult, String> {
    start_internal(app, state, Some("zz")).await
}

#[tauri::command]
pub async fn kata_write(
    state: tauri::State<'_, KataGoState>,
    line: String,
) -> Result<(), String> {
    let stdin_arc = {
        let guard = state.inner.lock().await;
        let proc = guard
            .running
            .as_ref()
            .ok_or_else(|| "KataGo 引擎未运行".to_string())?;
        Arc::clone(&proc.stdin)
    };
    let payload = if line.ends_with('\n') {
        line
    } else {
        format!("{line}\n")
    };
    let mut stdin_guard = stdin_arc.lock().await;
    let stdin = stdin_guard
        .as_mut()
        .ok_or_else(|| "KataGo 引擎未运行".to_string())?;
    stdin
        .write_all(payload.as_bytes())
        .await
        .map_err(|e| format!("写入 KataGo 管道失败: {e}"))?;
    stdin
        .flush()
        .await
        .map_err(|e| format!("刷新 KataGo 管道失败: {e}"))?;
    Ok(())
}

#[tauri::command]
pub async fn kata_stop(
    state: tauri::State<'_, KataGoState>,
    reason: Option<String>,
) -> Result<(), String> {
    stop_running_process(&state, reason.as_deref().unwrap_or("manual")).await;
    Ok(())
}

#[tauri::command]
pub async fn desktop_hardware_info() -> Result<crate::engine::hardware::HardwareCapabilities, String> {
    Ok(probe_hardware().clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_rule_and_backend_handles_variants() {
        assert_eq!(normalize_rule("FREESTYLE"), "freestyle");
        assert_eq!(normalize_rule("standard"), "standard");
        assert_eq!(normalize_rule("unknown"), "renju");
        assert_eq!(normalize_backend("OpenCL"), "opencl");
        assert_eq!(normalize_backend("CPU"), "cpu");
        assert_eq!(normalize_backend("other"), "auto");
    }

    #[test]
    fn adapt_default_cfg_clamps_cpu_batch_and_cache() {
        let adapted_cpu = adapt_default_cfg(EMBEDDED_DEFAULT_CFG, "cpu");
        assert!(adapted_cpu.contains("nnMaxBatchSize = 16"));
        let adapted_ocl = adapt_default_cfg(EMBEDDED_DEFAULT_CFG, "opencl");
        assert!(adapted_ocl.contains("nnMaxBatchSize = 64"));
    }

    #[test]
    fn opencl_tuning_cache_check_detects_non_empty_files() {
        let tmp = std::env::temp_dir().join(format!(
            "banbu-katago-test-{}",
            std::process::id()
        ));
        let tuning = tmp.join("KataGoData").join("opencltuning");
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tuning).unwrap();
        assert!(!has_opencl_tuning_cache(&tmp));
        fs::write(tuning.join("tune11_test.txt"), b"tuned").unwrap();
        assert!(has_opencl_tuning_cache(&tmp));
        let _ = fs::remove_dir_all(&tmp);
    }
}
