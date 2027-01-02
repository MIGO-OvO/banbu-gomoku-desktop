import { Cpu, Globe, LoaderCircle, Sparkles } from "lucide-react";
import { isTauri } from "../../platform/runtime";
import { nativeEngineInfo, nativeKataGoInfo } from "./native-engine";
import { useEngineLoadState } from "./engine-load-store";
import "./engine-status-pill.css";

interface EngineStatusPillProps {
  aiEngineChoice: "light" | "strong" | "tuned" | "kata" | "ikatago";
  kataActive: boolean;
  nativeEngineReady: boolean;
  enginePackReady: boolean;
  switchMinimized?: boolean;
  onExpandSwitch?: () => void;
}

export function EngineStatusPill({
  aiEngineChoice,
  kataActive,
  nativeEngineReady,
  enginePackReady,
  switchMinimized = false,
  onExpandSwitch,
}: EngineStatusPillProps) {
  const load = useEngineLoadState();
  const kataInfo = nativeKataGoInfo();
  const desktop = isTauri();

  let badgeText = "内置引擎";
  let detailText = "轻量网络 · 离线可用";
  let icon = <Cpu size={12} aria-hidden="true" />;

  if (aiEngineChoice === "ikatago") {
    badgeText = "云端 iKataGo";
    detailText = "WebSocket 远端算力";
    icon = <Globe size={12} aria-hidden="true" />;
  } else if (kataActive || (desktop && aiEngineChoice === "kata")) {
    const backendLabel = kataInfo?.activeBackend === "opencl"
      ? "GPU OpenCL"
      : kataInfo?.activeBackend === "cpu"
        ? "CPU"
        : "探测中";
    badgeText = `KataGo · ${backendLabel}`;
    detailText = kataInfo?.activeModelName
      || (kataInfo?.profile === "own" ? "极速小网 b10c128" : "满血大网");
    icon = <Sparkles size={12} aria-hidden="true" />;
  } else if (nativeEngineReady) {
    badgeText = desktop ? "Rapfi · 原生 AVX2" : "Rapfi · 本机原生";
    detailText = desktop ? `NNUE · ${nativeEngineInfo()?.cores} 个逻辑处理器` : `${nativeEngineInfo()?.cores || ""} 核原生加速`.trim();
  } else if (enginePackReady) {
    badgeText = "Rapfi · 冠军包";
    detailText = "WASM 完整权重已就绪";
  }

  const loading = Boolean(load && load.percent < 100);
  if (loading && load) {
    detailText = `${load.label || "正在准备"} (${Math.round(load.percent)}%)`;
    icon = <LoaderCircle size={12} className="app-toast-spinner" aria-hidden="true" />;
  }

  return (
    <div className={`engine-status-pill${loading ? " engine-status-pill--loading" : ""}`} role="status" aria-label="当前引擎状态">
      <div className="engine-status-pill-main">
        <span className="engine-status-badge">{icon}{badgeText}</span>
        <span className="engine-status-text" title={detailText}>{detailText}</span>
      </div>
      {switchMinimized && onExpandSwitch && (
        <button type="button" className="engine-status-pill-action" onClick={onExpandSwitch}>
          切换进度
        </button>
      )}
    </div>
  );
}
