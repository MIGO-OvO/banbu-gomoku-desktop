use super::hardware::probe_hardware;
use crate::platform::job_object::EngineJobGuard;
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    io,
    path::{Path, PathBuf},
    process::Stdio,
    sync::Arc,
    time::Duration,
};
use tauri::{ipc::Channel, AppHandle, Manager, State};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines},
    process::{Child, ChildStdin, ChildStdout, Command},
    sync::Mutex,
    time::timeout,
};

const EXE: &str = "pbrain-rapfi-windows-avx2.exe";
type Output = Lines<BufReader<ChildStdout>>;

pub struct RapfiState {
    process: Mutex<Option<Process>>,
    job: Option<EngineJobGuard>,
}

impl RapfiState {
    pub fn new() -> Self {
        Self {
            process: Mutex::new(None),
            job: EngineJobGuard::new(),
        }
    }

    pub async fn stop(&self) {
        if let Some(mut process) = self.process.lock().await.take() {
            let _ = process.child.kill().await;
        }
    }
}

fn engine_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .resource_dir()
        .map_err(|e| e.to_string())?
        .join("engines/rapfi");
    #[cfg(debug_assertions)]
    if !dir.join(EXE).is_file() {
        return Ok(Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/engines/rapfi"));
    }
    Ok(dir)
}

fn assets() -> serde_json::Value {
    let manifest: serde_json::Value = serde_json::from_str(include_str!(
        "../../../scripts/desktop-engines.manifest.json"
    ))
    .unwrap();
    manifest["rapfi"]["outputs"].clone()
}

fn available(dir: &Path, avx2: bool) -> bool {
    if !cfg!(all(windows, target_arch = "x86_64")) || !avx2 {
        return false;
    }
    assets()
        .as_object()
        .unwrap()
        .keys()
        .all(|file| dir.join(file).is_file())
}

fn verify_assets(dir: &Path) -> io::Result<()> {
    for (name, expected) in assets().as_object().unwrap() {
        let hash = Sha256::digest(std::fs::read(dir.join(name))?);
        if hash.iter().map(|b| format!("{b:02x}")).collect::<String>() != *expected {
            return Err(io::Error::other(format!("Rapfi 文件校验失败：{name}")));
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn rapfi_probe(app: AppHandle) -> Result<serde_json::Value, String> {
    let dir = engine_dir(&app)?;
    let hw = probe_hardware();
    let ready = available(&dir, hw.avx2);
    Ok(
        serde_json::json!({"available": ready, "abi": hw.arch, "cores": hw.logical_cores,
        "assetsCopied": ready, "binaryPath": dir.join(EXE), "binaryVariant": ready.then_some("avx2")}),
    )
}

// Only accept a complete worker search. Rapfi also has file and database commands.
fn validate(commands: &[String], cores: usize, background: bool) -> Result<(), &'static str> {
    let [start, options @ .., board, nbest] = commands else {
        return Err("Incomplete Rapfi search");
    };
    let number = |s: &str| s.parse::<usize>().map_err(|_| "Invalid Rapfi number");
    let size = number(start.strip_prefix("START ").ok_or("Missing START")?)?;
    let count = number(nbest.strip_prefix("YXNBEST ").ok_or("Missing YXNBEST")?)?;
    if !(5..=22).contains(&size) || !(1..=10).contains(&count) {
        return Err("Invalid Rapfi size or candidate count");
    }
    if background && (size != 15 || count != 1) {
        return Err("Invalid Rapfi prediction");
    }
    let mut keys = HashSet::new();
    for option in options {
        let (key, value) = option
            .strip_prefix("INFO ")
            .and_then(|s| s.split_once(' '))
            .ok_or("Expected INFO")?;
        let n = number(value)?;
        let valid = match key {
            "RULE" => n <= 2,
            "THREAD_NUM" => (1..=cores).contains(&n),
            "MAX_MEMORY" => (16 << 20..=2048 << 20).contains(&n),
            "TIMEOUT_TURN" if background => (100..=3000).contains(&n),
            "TIMEOUT_TURN" => n <= 300_000,
            "MAX_DEPTH" | "START_DEPTH" => (1..=512).contains(&n),
            "SHOW_DETAIL" => n == 2,
            _ => false,
        };
        if !valid || !keys.insert(key) {
            return Err("Invalid Rapfi option");
        }
    }
    if ![
        "RULE",
        "THREAD_NUM",
        "TIMEOUT_TURN",
        "MAX_DEPTH",
        "SHOW_DETAIL",
    ]
    .iter()
    .all(|key| keys.contains(key))
    {
        return Err("Missing Rapfi options");
    }
    let moves = board
        .strip_prefix("YXBOARD ")
        .and_then(|s| s.strip_suffix("DONE"))
        .ok_or("Expected YXBOARD")?;
    let mut seen = HashSet::new();
    if !moves.is_empty() && !moves.ends_with(' ') {
        return Err("Invalid YXBOARD");
    }
    for point in moves.split_terminator(' ') {
        let mut fields = point.split(',');
        let x = number(fields.next().unwrap_or_default())?;
        let y = number(fields.next().unwrap_or_default())?;
        if x >= size
            || y >= size
            || !matches!(fields.next(), Some("1" | "2"))
            || fields.next().is_some()
            || !seen.insert((x, y))
        {
            return Err("Invalid Rapfi point");
        }
    }
    Ok(())
}

struct Process {
    child: Child,
    stdin: ChildStdin,
    output: Arc<Mutex<Option<Output>>>,
    options: Vec<String>,
    background: bool,
}

impl Process {
    async fn launch(dir: &Path, job: Option<&EngineJobGuard>) -> io::Result<Self> {
        let path = dir.to_owned();
        tokio::task::spawn_blocking(move || verify_assets(&path)).await??;
        let mut cmd = Command::new(dir.join(EXE));
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000);
        let mut child = cmd
            .current_dir(dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true)
            .spawn()?;
        if let Some(job) = job {
            job.assign_child(&child);
        }
        let mut stdin = child.stdin.take().unwrap();
        let mut lines = BufReader::new(child.stdout.take().unwrap()).lines();
        stdin.write_all(b"ABOUT\n").await?;
        timeout(Duration::from_secs(8), async {
            let mut nnue = false;
            while let Some(line) = lines.next_line().await? {
                nnue |= line.contains("Evaluator set to mix9svq");
                if line.starts_with("name=") {
                    if nnue && line.contains("\"Rapfi\"") && line.contains("AVX2") {
                        return Ok(());
                    }
                    break;
                }
            }
            Err(io::Error::other("Rapfi AVX2 / mix9svq handshake failed"))
        })
        .await??;
        Ok(Self {
            child,
            stdin,
            output: Arc::new(Mutex::new(Some(lines))),
            options: vec![],
            background: false,
        })
    }

    // While thinking, Rapfi ignores START. Wait for the old final coordinate before reusing stdin.
    async fn cancel(&mut self) -> io::Result<()> {
        if self.output.try_lock().is_err() {
            self.stdin.write_all(b"YXSTOP\n").await?;
            drop(timeout(Duration::from_secs(3), self.output.lock()).await?);
        }
        Ok(())
    }

    async fn search(
        &mut self,
        commands: &[String],
        channel: Channel<Option<Vec<String>>>,
        background: bool,
    ) -> io::Result<()> {
        if background && self.output.try_lock().is_err() {
            let _ = channel.send(None);
            return Ok(());
        }
        self.cancel().await?;
        if self.background != background {
            #[cfg(windows)]
            if let Some(handle) = self.child.raw_handle() {
                use windows_sys::Win32::System::Threading::{
                    SetPriorityClass, BELOW_NORMAL_PRIORITY_CLASS, NORMAL_PRIORITY_CLASS,
                };
                let priority = if background {
                    BELOW_NORMAL_PRIORITY_CLASS
                } else {
                    NORMAL_PRIORITY_CLASS
                };
                if unsafe { SetPriorityClass(handle, priority) } == 0 {
                    return Err(io::Error::last_os_error());
                }
            }
            self.background = background;
        }
        let mut output = self.output.clone().lock_owned().await;
        let mut lines = output
            .take()
            .ok_or_else(|| io::Error::other("Rapfi stream closed"))?;
        let mut batch = vec![commands[0].as_str()];
        let mut options = commands[1..commands.len() - 2].to_vec();
        if !options.iter().any(|s| s.starts_with("INFO START_DEPTH ")) {
            options.push("INFO START_DEPTH 1".into());
        }
        batch.extend(
            options
                .iter()
                .filter(|s| !self.options.contains(s))
                .map(String::as_str),
        );
        batch.extend(commands[commands.len() - 2..].iter().map(String::as_str));
        self.stdin
            .write_all(format!("{}\n", batch.join("\n")).as_bytes())
            .await?;
        self.options = options;
        tokio::spawn(async move {
            let mut frame = vec![];
            let mut prediction = None;
            while let Ok(Some(line)) = lines.next_line().await {
                if line.starts_with("ERROR") || line.starts_with("UNKNOWN") {
                    break;
                }
                let done = line
                    .split_once(',')
                    .is_some_and(|(x, y)| x.parse::<u8>().is_ok() && y.parse::<u8>().is_ok());
                if background && !done {
                    if line.starts_with("INFO BESTLINE ") {
                        prediction = Some(line);
                    }
                    continue;
                }
                if let Some(pv) = prediction.take() {
                    frame.push(pv);
                }
                let flush = done || line == "OK" || line == "INFO PV DONE" || frame.len() >= 32;
                // This build emits one bare coordinate after all MultiPV frames.
                frame.push(if done {
                    format!("BESTMOVE {line}")
                } else {
                    line
                });
                if flush {
                    let _ = channel.send(Some(std::mem::take(&mut frame)));
                }
                if done {
                    *output = Some(lines);
                    return;
                }
            }
            let _ = channel.send(None);
        });
        Ok(())
    }
}

#[tauri::command]
pub async fn rapfi_start(
    app: AppHandle,
    state: State<'_, RapfiState>,
) -> Result<serde_json::Value, String> {
    let hw = probe_hardware();
    let mut slot = state.process.lock().await;
    if !slot.as_mut().is_some_and(|p| {
        matches!(p.child.try_wait(), Ok(None))
            && !p.output.try_lock().is_ok_and(|stream| stream.is_none())
    }) {
        *slot = None;
        let dir = engine_dir(&app)?;
        if !available(&dir, hw.avx2) {
            return Err("Rapfi AVX2 unavailable".into());
        }
        *slot = Some(
            Process::launch(&dir, state.job.as_ref())
                .await
                .map_err(|e| e.to_string())?,
        );
    }
    Ok(serde_json::json!({"running": true, "cores": hw.logical_cores}))
}

#[tauri::command]
pub async fn rapfi_search(
    state: State<'_, RapfiState>,
    commands: Vec<String>,
    on_output: Channel<Option<Vec<String>>>,
    background: Option<bool>,
) -> Result<(), String> {
    let background = background.unwrap_or(false);
    validate(&commands, probe_hardware().logical_cores, background)?;
    let mut slot = state.process.lock().await;
    let process = slot.as_mut().ok_or("Rapfi is not running")?;
    if let Err(e) = process.search(&commands, on_output, background).await {
        *slot = None;
        return Err(e.to_string());
    }
    Ok(())
}

#[tauri::command]
pub async fn rapfi_cancel(state: State<'_, RapfiState>) -> Result<(), String> {
    let mut slot = state.process.lock().await;
    if let Some(process) = slot.as_mut() {
        if let Err(e) = process.cancel().await {
            *slot = None;
            return Err(e.to_string());
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn rapfi_stop(state: State<'_, RapfiState>) -> Result<(), String> {
    state.stop().await;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(rule: u8, ms: usize) -> Vec<String> {
        format!("START 15\nINFO RULE {rule}\nINFO THREAD_NUM 1\nINFO MAX_MEMORY 67108864\nINFO TIMEOUT_TURN {ms}\nINFO MAX_DEPTH 96\nINFO SHOW_DETAIL 2\nYXBOARD 7,7,1 8,8,2 6,5,1 9,6,2 DONE\nYXNBEST 3")
            .lines().map(str::to_owned).collect()
    }

    #[test]
    fn rejects_unsupported_hardware_and_untrusted_commands() {
        assert!(!available(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("resources/engines/rapfi")
                .as_path(),
            false
        ));
        assert!(!available(Path::new("missing-rapfi-assets"), true));
        let mut commands = request(2, 500);
        assert!(validate(&commands, 1, false).is_ok());
        assert!(validate(&commands, 1, true).is_err());
        let mut prediction = commands.clone();
        prediction[8] = "YXNBEST 1".into();
        assert!(validate(&prediction, 1, true).is_ok());
        for ms in [0, 3001] {
            prediction[4] = format!("INFO TIMEOUT_TURN {ms}");
            assert!(validate(&prediction, 1, true).is_err());
        }
        commands[7] = "YXBOARD DONE".into();
        assert!(validate(&commands, 1, false).is_ok());
        for (index, line) in [
            (0, "START 23"),
            (1, "INFO RULE 5"),
            (2, "INFO THREAD_NUM 2"),
            (3, "INFO MAX_MEMORY 4294967296"),
            (4, "INFO TIMEOUT_TURN 0\nEND"),
            (5, "YXLOAD abc"),
            (7, "YXBOARD 7,7,1 7,7,2 DONE"),
            (7, "YXBOARD 0,15,1 DONE"),
            (7, "YXBOARD\nEND DONE"),
            (8, "YXNBEST 0"),
        ] {
            let mut invalid = commands.clone();
            invalid[index] = line.into();
            assert!(validate(&invalid, 1, false).is_err(), "{line}");
        }
    }

    #[tokio::test]
    #[ignore = "requires Windows AVX2 and npm run prepare:desktop"]
    async fn native_rules_interrupt_and_reuse() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("resources/engines/rapfi");
        assert!(available(&dir, probe_hardware().avx2));
        let state = RapfiState::new();
        let mut process = Process::launch(&dir, state.job.as_ref()).await.unwrap();
        let pid = process.child.id();
        for (rule, ms, weights) in [
            (2, 0, vec!["renju_bs15_black", "renju_bs15_white"]),
            (0, 350, vec!["freestyle_bsmix"]),
            (1, 350, vec!["standard_bs15"]),
        ] {
            let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
            let channel = Channel::new(move |body| {
                let tauri::ipc::InvokeResponseBody::Json(json) = body else {
                    panic!("expected JSON")
                };
                tx.send(serde_json::from_str::<Vec<String>>(&json).unwrap())
                    .unwrap();
                Ok(())
            });
            process
                .search(&request(rule, ms), channel, false)
                .await
                .unwrap();
            let mut lines = vec![];
            timeout(Duration::from_secs(8), async {
                while let Some(frame) = rx.recv().await {
                    let pv = frame.iter().any(|s| s == "INFO PV DONE");
                    lines.extend(frame);
                    if ms == 0 && pv {
                        process.cancel().await.unwrap();
                    }
                }
            })
            .await
            .unwrap();
            assert_eq!(lines.first().unwrap(), "OK");
            for weight in weights {
                assert!(
                    lines.iter().any(|s| s.contains(weight)),
                    "{weight}: {lines:?}"
                );
            }
            assert!(lines.iter().any(|s| s.starts_with("INFO WINRATE ")));
            assert!(lines.last().unwrap().starts_with("BESTMOVE "));
            assert_eq!(process.child.id(), pid);
        }
        let mut prediction = request(1, 3000);
        prediction[8] = "YXNBEST 1".into();
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
        let channel = move || {
            let tx = tx.clone();
            Channel::new(move |body| {
                let tauri::ipc::InvokeResponseBody::Json(json) = body else {
                    unreachable!()
                };
                tx.send(serde_json::from_str::<Option<Vec<String>>>(&json).unwrap())
                    .unwrap();
                Ok(())
            })
        };
        process.search(&prediction, channel(), true).await.unwrap();
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(rx.try_recv().is_err());
        assert!(process.background);
        process
            .search(&request(1, 350), channel(), false)
            .await
            .unwrap();
        assert!(!process.background);
        let last = rx.recv().await.unwrap().unwrap();
        assert!(last.len() <= 2 && last.last().unwrap().starts_with("BESTMOVE "));
        assert_eq!(rx.recv().await.unwrap().unwrap()[0], "OK");
        process.search(&prediction, channel(), true).await.unwrap();
        timeout(Duration::from_secs(3), async {
            let mut rejected = false;
            let mut finished = false;
            while !rejected || !finished {
                match rx.recv().await.unwrap() {
                    None => rejected = true,
                    Some(frame) => finished |= frame.last().unwrap().starts_with("BESTMOVE "),
                }
            }
        })
        .await
        .unwrap();
        assert_eq!(process.child.id(), pid);
        *state.process.lock().await = Some(process);
        state.stop().await;
        assert!(state.process.lock().await.is_none());
    }
}
