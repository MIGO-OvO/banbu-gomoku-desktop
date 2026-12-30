import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauri } from "./runtime";

export interface KataModelInfo {
  id: string;
  name: string;
  tier: "full" | "fast" | "custom";
  ruleScope: string;
  path: string;
  sizeBytes: number;
  builtin: boolean;
  exists: boolean;
}

export interface DesktopHardwareInfo {
  os: string;
  arch: string;
  cpuBrand: string;
  physicalCores: number;
  logicalCores: number;
  totalMemoryMb: number;
  avx2: boolean;
  openclRuntime: boolean;
  gpuNames: string[];
  recommendedThreads: number;
  recommendedCachePower: number;
}

export interface TauriKataProbe {
  available: boolean;
  payloadReady: boolean;
  abi: string;
  cores: number;
  binaryPath: string;
  profile: string;
  activeBinary: string;
  zzAvailable: boolean;
  dotprodCapable: boolean;
  zzRequiresDotprod: boolean;
  rule: string;
  freestyleAvailable: boolean;
  backend: "auto" | "opencl" | "cpu";
  activeBackend: "opencl" | "cpu" | "none";
  openclAvailable: boolean;
  cpuAvailable: boolean;
  openclTuned: boolean;
  gpuName: string;
  activeModelName: string;
  activeModelPath: string;
  workDir: string;
  models: KataModelInfo[];
}

export interface CustomModelEntry {
  id: string;
  name: string;
  ruleScope: string;
  path: string;
}

const EVENT_MAP: Record<string, string> = {
  stdout: "katago://stdout",
  exit: "katago://exit",
};

// WebView2 的并发 IPC 可能乱序。上一批写入期间收到的摆子命令合并成一次管道写入。
const pendingLines: string[] = [];
let lastWrite = Promise.resolve();
function writeKata({ line }: { line: string }) {
  pendingLines.push(line);
  if (pendingLines.length === 1) {
    const flush = () => invoke<void>("kata_write", { line: pendingLines.splice(0).join("\n") });
    lastWrite = lastWrite.then(flush, flush);
  }
  return lastWrite;
}

/**
 * Provides the exact same surface as Capacitor's NativeKataGoApi so
 * `src/features/ai/native-engine.ts` and `public/rapfi/rapfi-worker.js`
 * can drive the desktop Rust KataGo process without duplicating protocol code.
 */
export const createTauriKataApi = () => ({
  check: () => invoke<TauriKataProbe>("kata_probe"),
  prepare: () => invoke<{ ready: boolean; dir: string }>("kata_prepare"),
  start: () => invoke<{ running: boolean; spawned?: boolean }>("kata_start"),
  startZz: () => invoke<{ running: boolean; spawned?: boolean }>("kata_start_zz"),
  setProfile: (options: { profile: string }) =>
    invoke<{ profile: string }>("kata_set_profile", { profile: options.profile }),
  setRule: (options: { rule: string }) =>
    invoke<{ rule: string }>("kata_set_rule", { rule: options.rule }),
  write: writeKata,
  stop: (options?: { reason?: string }) =>
    invoke<void>("kata_stop", { reason: options?.reason ?? null }),
  diag: (options: { text: string }) => invoke<void>("kata_diag", { text: options.text }),
  addListener: (
    event: string,
    handler: (payload: Record<string, unknown>) => void,
  ): Promise<{ remove: () => Promise<void> }> => {
    const channel = EVENT_MAP[event] ?? event;
    return listen<Record<string, unknown>>(channel, (ev) => {
      handler(ev.payload ?? {});
    }).then((unlisten: UnlistenFn) => ({
      remove: async () => {
        unlisten();
      },
    }));
  },
});

export const tauriSetKataBackend = async (backend: "auto" | "opencl" | "cpu"): Promise<boolean> => {
  if (!isTauri()) return false;
  await invoke("kata_set_backend", { backend });
  return true;
};

export const tauriReadKataCfg = async (): Promise<string | null> => {
  if (!isTauri()) return null;
  try {
    return await invoke<string>("kata_read_cfg");
  } catch {
    return null;
  }
};

export const tauriWriteKataCfg = async (content: string): Promise<boolean> => {
  if (!isTauri()) return false;
  try {
    await invoke("kata_write_cfg", { content });
    return true;
  } catch {
    return false;
  }
};

export const tauriListKataModels = async (): Promise<KataModelInfo[]> => {
  if (!isTauri()) return [];
  return invoke<KataModelInfo[]>("kata_list_models");
};

export const tauriImportKataModel = async (
  path: string,
  options?: { name?: string; ruleScope?: string },
): Promise<CustomModelEntry> => {
  return invoke<CustomModelEntry>("kata_import_model", {
    path,
    name: options?.name ?? null,
    ruleScope: options?.ruleScope ?? "all",
  });
};

export const tauriRemoveKataModel = async (id: string): Promise<void> => {
  await invoke("kata_remove_model", { id });
};

export const tauriHardwareInfo = async (): Promise<DesktopHardwareInfo | null> => {
  if (!isTauri()) return null;
  try {
    return await invoke<DesktopHardwareInfo>("desktop_hardware_info");
  } catch {
    return null;
  }
};
