import { Channel, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isTauri } from "./runtime";

// 进程由所有 Worker 共享。每轮独立的 Channel 只把结果交给发起搜索的 Worker。
let rapfiQueue = Promise.resolve();
let rapfiOwner: symbol | null = null;
let rapfiStarted = false;
function enqueueRapfi<T>(run: () => Promise<T>) {
  const result = rapfiQueue.then(run);
  rapfiQueue = result.then(() => undefined, () => undefined);
  return result;
}

async function startRapfi() {
  const result = await invoke<{ running: boolean; cores: number }>("rapfi_start");
  rapfiStarted = true;
  return result;
}

// 预判与前台共用进程、线程池和置换表。前台随时可以接管，预判结果不经过分析 Worker。
export function ponderRapfi(commands: string[], done: (coordinate: string | null, reply?: string) => void) {
  const token = Symbol();
  let disposed = false;
  const finish = (move: string | null, reply?: string) => {
    if (disposed || token !== rapfiOwner) return;
    if (!move) rapfiStarted = false;
    rapfiOwner = null;
    done(move, reply);
  };
  void enqueueRapfi(async () => {
    if (disposed) return;
    if (rapfiOwner) return done(null);
    rapfiOwner = token;
    if (!rapfiStarted) await startRapfi();
    if (disposed || token !== rapfiOwner) return;
    const onOutput = new Channel<string[] | null>((lines) => {
      if (!lines) return finish(null);
      const last = lines[lines.length - 1];
      if (!last?.startsWith("BESTMOVE ")) return;
      const move = last.slice(9);
      const pv = lines[0].match(/^INFO BESTLINE (\d+,\d+) (\d+,\d+)/);
      finish(move, pv?.[1] === move ? pv[2] : undefined);
    });
    await invoke("rapfi_search", { commands, onOutput, background: true });
  }).catch(() => finish(null));
  return () => {
    disposed = true;
    if (rapfiOwner !== token) return;
    rapfiOwner = null;
    void enqueueRapfi(() => invoke("rapfi_cancel")).catch(() => { rapfiStarted = false; });
  };
}

export function createTauriRapfiApi() {
  const listeners = new Map<string, (payload: Record<string, unknown>) => void>();
  let round: symbol | null = null;
  let batch: string[] = [];
  const cancel = () => round && round === rapfiOwner
    ? enqueueRapfi(() => invoke<void>("rapfi_cancel"))
    : Promise.resolve();
  return {
    check: () => invoke<{ available: boolean; abi: string; cores: number; assetsCopied: boolean; binaryPath: string; binaryVariant?: string }>("rapfi_probe"),
    start: () => enqueueRapfi(startRapfi),
    stop: () => {
      rapfiOwner = null;
      return enqueueRapfi(() => {
        rapfiStarted = false;
        return invoke<void>("rapfi_stop");
      });
    },
    addListener(event: string, handler: (payload: Record<string, unknown>) => void) {
      listeners.set(event, handler);
      return { remove: async () => {
        listeners.delete(event);
        if (event === "stdout") {
          const pending = cancel();
          if (round === rapfiOwner) rapfiOwner = null;
          round = null;
          await pending;
        }
      } };
    },
    async write({ line }: { line: string }) {
      if (line === "YXSTOP") return cancel();
      if (line.startsWith("START ")) batch = [];
      batch.push(line);
      if (!line.startsWith("YXNBEST ")) return;
      const commands = batch;
      batch = [];
      const token = Symbol();
      round = rapfiOwner = token;
      await enqueueRapfi(async () => {
        if (token !== round || token !== rapfiOwner) return;
        const onOutput = new Channel<string[] | null>((lines) => {
          if (token !== round || token !== rapfiOwner) return;
          if (!lines) {
            rapfiStarted = false;
            rapfiOwner = null;
            listeners.get("exit")?.({ code: -1 });
            return;
          }
          for (const line of lines) listeners.get("stdout")?.({ line });
          if (lines[lines.length - 1]?.startsWith("BESTMOVE ")) rapfiOwner = null;
        });
        try {
          await invoke<void>("rapfi_search", { commands, onOutput });
        } catch (error) {
          if (token !== round || token !== rapfiOwner) return;
          rapfiOwner = null;
          rapfiStarted = false;
          throw error;
        }
      });
    },
  };
}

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
