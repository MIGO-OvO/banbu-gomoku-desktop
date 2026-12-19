import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Cpu, Globe, LoaderCircle, RefreshCw, Settings2, Sparkles, Zap } from "lucide-react";
import { useEngineLoadState } from "../features/ai/engine-load-store";
import {
  KATA_VISIT_CHOICES,
  applyKataSettings,
  loadKataSettings,
  restartKataEngine,
  subscribeKataSettings,
  type KataSettings,
} from "../features/ai/kata-settings";
import {
  isKataProcessReady,
  nativeKataGoInfo,
  nativeKataProfile,
  refreshNativeKataGoProbe,
  setNativeKataProfile,
  subscribeKataProcessReady,
} from "../features/ai/native-engine";
import type { AiEngineChoice } from "../features/ai/useEngineSwitch";
import { tauriSetKataBackend } from "../platform/tauri-engine-bridge";

export interface DesktopEnginePopoverProps {
  open: boolean;
  onClose: () => void;
  aiEngineChoice: AiEngineChoice;
  kataActive: boolean;
  nativeEngineReady: boolean;
  onChangeEngineChoice: (choice: AiEngineChoice) => void;
  onRetryKata: () => void;
  onOpenModelHub: () => void;
  onToast?: (message: string) => void;
}

/**
 * Single Source of Truth popover anchored to the title-bar engine chip.
 * Replaces opening the sprawling mobile QuickDrawer just to inspect/switch AI engines.
 */
export function DesktopEnginePopover({
  open,
  onClose,
  aiEngineChoice,
  kataActive,
  onChangeEngineChoice,
  onRetryKata,
  onOpenModelHub,
  onToast,
}: DesktopEnginePopoverProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const load = useEngineLoadState();
  const [kataWarm, setKataWarm] = useState(isKataProcessReady);
  const [kataSettings, setKataSettings] = useState<KataSettings>(loadKataSettings);
  const [probe, setProbe] = useState(() => nativeKataGoInfo());
  const [profile, setProfile] = useState(() => nativeKataProfile().profile);
  const [busy, setBusy] = useState(false);

  useEffect(() => subscribeKataProcessReady(setKataWarm), []);
  useEffect(() => subscribeKataSettings(() => setKataSettings(loadKataSettings())), []);

  useEffect(() => {
    if (!open) return;
    setProbe(nativeKataGoInfo());
    setProfile(nativeKataProfile().profile);
    const onPointerDown = (event: MouseEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) {
        const chip = (event.target as HTMLElement | null)?.closest(".desktop-engine-chip");
        if (!chip) onClose();
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const isError = load?.phase === "error";
  const isLoading = Boolean(load && !isError && load.percent < 100);
  const availability = nativeKataProfile();
  const activeEngine = aiEngineChoice === "ikatago" ? "ikatago" : (kataActive || aiEngineChoice === "kata") ? "kata" : "strong";
  const customModels = probe?.models?.filter((m) => m.tier === "custom" && m.exists) ?? [];

  const switchBackend = async (next: "auto" | "opencl" | "cpu") => {
    if (busy) return;
    setBusy(true);
    try {
      await tauriSetKataBackend(next);
      setProbe(await refreshNativeKataGoProbe());
      restartKataEngine();
      onToast?.(`已切换计算后端为「${next === "auto" ? "自动优先 GPU" : next === "opencl" ? "GPU OpenCL" : "CPU Eigen"}」`);
    } finally {
      setBusy(false);
    }
  };

  const switchProfile = async (next: string) => {
    if (busy || next === profile) return;
    setBusy(true);
    try {
      const ok = await setNativeKataProfile(next);
      if (ok) {
        setProbe(await refreshNativeKataGoProbe());
        setProfile(nativeKataProfile().profile);
        restartKataEngine();
        onToast?.("已切换模型档位，引擎重启生效");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={ref} className="desk-engine-pop" role="dialog" aria-label="引擎控制中心">
      <div className="desk-engine-pop-head">
        <div>
          <b>推理引擎</b>
          <small>
            {isError
              ? "引擎启动异常"
              : isLoading && load
                ? `${load.label} ${Math.round(load.percent)}%`
                : activeEngine === "kata"
                  ? `KataGo ${probe?.activeBackend === "opencl" ? "GPU" : "CPU"} · ${kataWarm ? "已就绪" : "待命"}`
                  : activeEngine === "ikatago"
                    ? "iKataGo 云端 WebSocket"
                    : "Rapfi 本地原生"}
          </small>
        </div>
        {isError && (
          <button type="button" className="desk-chip-btn" onClick={onRetryKata}>
            <RefreshCw size={12} aria-hidden="true" />重试
          </button>
        )}
      </div>

      {isLoading && load && (
        <div className="desk-engine-pop-progress">
          <div className="desk-engine-pop-bar">
            <span style={{ width: `${Math.max(6, Math.min(100, load.percent))}%` }} />
          </div>
          <small>
            <LoaderCircle size={11} className="app-toast-spinner" aria-hidden="true" />
            <span>{load.detail || load.label}</span>
          </small>
        </div>
      )}

      {isError && (
        <div className="desk-engine-pop-alert">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>{load?.detail || "引擎初始化失败，可切换 CPU 或 Rapfi 继续使用。"}</span>
        </div>
      )}

      <div className="desk-engine-seg" role="radiogroup" aria-label="选择引擎">
        <button
          type="button"
          className={activeEngine === "kata" ? "is-selected" : ""}
          onClick={() => onChangeEngineChoice("kata")}
        >
          <Sparkles size={14} aria-hidden="true" />
          <span>KataGo</span>
          {activeEngine === "kata" && <Check size={12} aria-hidden="true" />}
        </button>
        <button
          type="button"
          className={activeEngine === "strong" ? "is-selected" : ""}
          onClick={() => onChangeEngineChoice("strong")}
        >
          <Cpu size={14} aria-hidden="true" />
          <span>Rapfi</span>
          {activeEngine === "strong" && <Check size={12} aria-hidden="true" />}
        </button>
        <button
          type="button"
          className={activeEngine === "ikatago" ? "is-selected" : ""}
          onClick={() => onChangeEngineChoice("ikatago")}
        >
          <Globe size={14} aria-hidden="true" />
          <span>云端</span>
          {activeEngine === "ikatago" && <Check size={12} aria-hidden="true" />}
        </button>
      </div>

      {activeEngine === "kata" && (
        <div className="desk-engine-fields">
          <label className="desk-engine-field">
            <span>权重档位</span>
            <select value={profile} disabled={busy} onChange={(e) => { void switchProfile(e.target.value); }}>
              <option value="zz" disabled={!availability.zzAvailable}>
                满血大网 b28c512{!availability.zzAvailable ? "（未安装）" : ""}
              </option>
              <option value="own">极速小网 b10c128</option>
              {customModels.map((m) => (
                <option key={m.id} value={m.id}>自定义 · {m.name}</option>
              ))}
            </select>
          </label>

          <label className="desk-engine-field">
            <span>计算后端</span>
            <select
              value={probe?.backend ?? "auto"}
              disabled={busy}
              onChange={(e) => { void switchBackend(e.target.value as "auto" | "opencl" | "cpu"); }}
            >
              <option value="auto">自动（优先 GPU）</option>
              <option value="opencl" disabled={probe?.openclAvailable === false}>
                OpenCL GPU{probe?.gpuName ? ` · ${probe.gpuName}` : ""}
              </option>
              <option value="cpu" disabled={probe?.cpuAvailable === false}>CPU (AVX2/Eigen)</option>
            </select>
          </label>

          <label className="desk-engine-field">
            <span>算力预算</span>
            <select
              value={String(kataSettings.maxVisits ?? 0)}
              disabled={busy}
              onChange={(e) => {
                void applyKataSettings({ ...kataSettings, maxVisits: Number(e.target.value) }, { deferRestart: true })
                  .then((ok) => { if (ok) onToast?.("访问量上限已更新（下一手生效）"); });
              }}
            >
              {KATA_VISIT_CHOICES.map((opt) => (
                <option key={opt.visits} value={opt.visits}>{opt.label}</option>
              ))}
            </select>
          </label>
        </div>
      )}

      <div className="desk-engine-pop-foot">
        {activeEngine === "kata" && probe?.cpuAvailable && probe.activeBackend !== "cpu" && (isLoading || isError) && (
          <button type="button" className="desk-link-btn" onClick={() => { void switchBackend("cpu"); }}>
            <Zap size={12} aria-hidden="true" />改用 CPU
          </button>
        )}
        <button
          type="button"
          className="desk-link-btn desk-link-btn--primary"
          onClick={() => {
            onClose();
            onOpenModelHub();
          }}
        >
          <Settings2 size={12} aria-hidden="true" />
          <span>模型与引擎中心…</span>
        </button>
      </div>
    </div>
  );
}
