use serde::Serialize;
use std::path::Path;
use std::sync::OnceLock;
use sysinfo::System;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HardwareCapabilities {
    pub os: String,
    pub arch: String,
    pub cpu_brand: String,
    pub physical_cores: usize,
    pub logical_cores: usize,
    pub total_memory_mb: u64,
    pub avx2: bool,
    pub opencl_runtime: bool,
    pub gpu_names: Vec<String>,
    pub recommended_threads: usize,
    pub recommended_cache_power: u8,
}

static CACHED_HW: OnceLock<HardwareCapabilities> = OnceLock::new();

#[cfg(windows)]
fn detect_gpu_names_windows() -> Vec<String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let output = std::process::Command::new("powershell")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "(Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name) -join \"`n\"",
        ])
        .output();
    let Ok(out) = output else {
        return Vec::new();
    };
    if !out.status.success() {
        return Vec::new();
    }
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.contains("Virtual Display"))
        .map(ToString::to_string)
        .collect()
}

#[cfg(not(windows))]
fn detect_gpu_names_windows() -> Vec<String> {
    Vec::new()
}

fn has_avx2() -> bool {
    #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
    {
        return std::arch::is_x86_feature_detected!("avx2");
    }
    #[cfg(not(any(target_arch = "x86", target_arch = "x86_64")))]
    {
        false
    }
}

fn has_opencl_runtime() -> bool {
    #[cfg(windows)]
    {
        Path::new("C:\\Windows\\System32\\OpenCL.dll").exists()
    }
    #[cfg(not(windows))]
    {
        false
    }
}

pub fn probe_hardware() -> &'static HardwareCapabilities {
    CACHED_HW.get_or_init(|| {
        let mut sys = System::new_all();
        sys.refresh_cpu_all();
        sys.refresh_memory();

        let logical_cores = std::thread::available_parallelism()
            .map(|n| n.get())
            .unwrap_or(8);
        let physical_cores = sys.physical_core_count().unwrap_or(logical_cores / 2).max(1);
        let total_memory_mb = sys.total_memory() / (1024 * 1024);
        let cpu_brand = sys
            .cpus()
            .first()
            .map(|c| c.brand().trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Unknown CPU".to_string());

        let gpu_names = detect_gpu_names_windows();
        let opencl_runtime = has_opencl_runtime();

        let recommended_threads = if logical_cores >= 16 {
            16
        } else if logical_cores >= 8 {
            8
        } else {
            4
        };
        let recommended_cache_power = if total_memory_mb >= 16_000 {
            22
        } else if total_memory_mb >= 8_000 {
            20
        } else {
            18
        };

        HardwareCapabilities {
            os: std::env::consts::OS.to_string(),
            arch: std::env::consts::ARCH.to_string(),
            cpu_brand,
            physical_cores,
            logical_cores,
            total_memory_mb,
            avx2: has_avx2(),
            opencl_runtime,
            gpu_names,
            recommended_threads,
            recommended_cache_power,
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hardware_probe_returns_sane_values() {
        let hw = probe_hardware();
        assert!(hw.logical_cores >= 1);
        assert!(hw.physical_cores >= 1);
        assert!(hw.recommended_threads >= 4);
        assert!(hw.recommended_cache_power >= 18);
    }
}
