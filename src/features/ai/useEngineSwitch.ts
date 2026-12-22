import { useCallback, useEffect, useRef, useState } from "react";
import { isTauri } from "../../platform/runtime";
import type { EngineSwitchChannel, EngineSwitchStatus } from "../../ui/overlays/EngineSwitchOverlay";
import { engineLoadStore } from "./engine-load-store";
import { loadIkatagoConfig } from "./ikatago";
import { isKataProcessReady, kataDiag } from "./native-engine";

export type AiEngineChoice = "light" | "strong" | "tuned" | "kata" | "ikatago";

export interface EngineSwitchState {
  id: number;
  from: AiEngineChoice;
  to: AiEngineChoice;
  channel: EngineSwitchChannel;
  status: EngineSwitchStatus;
  percent: number;
  phase?: string;
  error?: string;
  canCancel: boolean;
  retryAction?: () => void;
  fallbackAction?: () => void;
  fallbackLabel?: string;
}

export const ENGINE_SWITCH_FALLBACK_GRACE_MS = 12_000;

export const aiEngineChoiceLabel = (choice: AiEngineChoice): string => {
  if (choice === "kata") return "KataGo";
  if (choice === "ikatago") return "iKataGo";
  if (choice === "tuned") return "rapfi 自调";
  if (choice === "light") return "rapfi 轻量";
  return "rapfi";
};

export const engineSwitchChannelFor = (choice: AiEngineChoice): EngineSwitchChannel => {
  if (choice !== "ikatago") return "local";
  try {
    const raw = loadIkatagoConfig().serverUrl.trim();
    const host = new URL(raw).hostname.toLowerCase();
    if (host === "localhost" || host === "127.0.0.1" || host === "::1" || /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(host)) return "internal";
  } catch { /* invalid or incomplete config is handled by the config state */ }
  return "cloud";
};

export function useEngineSwitch({ onToast }: { onToast: (msg: string) => void }) {
  const [engineSwitch, setEngineSwitch] = useState<EngineSwitchState | null>(null);
  const [engineSwitchMinimized, setEngineSwitchMinimized] = useState(false);
  const engineSwitchMinimizedRef = useRef(false);
  const engineSwitchIdRef = useRef(0);
  const engineSwitchTargetRef = useRef<AiEngineChoice | null>(null);
  const engineSwitchStatusRef = useRef<EngineSwitchStatus | null>(null);
  const engineSwitchTimerRef = useRef<number | null>(null);
  const engineSwitchWatchdogRef = useRef<number | null>(null);
  const engineSwitchFallbackTimerRef = useRef<number | null>(null);
  const engineSwitchStartRef = useRef(0);

  const setEngineSwitchMinimizedState = useCallback((minimized: boolean) => {
    engineSwitchMinimizedRef.current = minimized;
    setEngineSwitchMinimized(minimized);
  }, []);

  useEffect(() => () => {
    if (engineSwitchTimerRef.current !== null) window.clearTimeout(engineSwitchTimerRef.current);
    if (engineSwitchWatchdogRef.current !== null) window.clearTimeout(engineSwitchWatchdogRef.current);
    if (engineSwitchFallbackTimerRef.current !== null) window.clearTimeout(engineSwitchFallbackTimerRef.current);
  }, []);

  const updateEngineSwitch = useCallback((patch: Partial<EngineSwitchState>) => {
    setEngineSwitch((current) => {
      if (!current || current.id !== engineSwitchIdRef.current) return current;
      if (current.status === "config" && patch.status === "loading") return current;
      if ((current.status === "success" || current.status === "failure" || current.status === "same")
        && patch.status && patch.status !== current.status
        && !(current.status === "failure" && patch.status === "success")) return current;
      return { ...current, ...patch };
    });
  }, []);

  const settleEngineSwitch = useCallback((status: EngineSwitchStatus, patch: Partial<EngineSwitchState> = {}) => {
    if (!engineSwitchTargetRef.current) return;
    if (engineSwitchStatusRef.current === "success" || engineSwitchStatusRef.current === "same") return;
    engineSwitchStatusRef.current = status;
    const id = engineSwitchIdRef.current;
    kataDiag(`switch: settle id=${id} status=${status} after ${Date.now() - engineSwitchStartRef.current}ms`);
    updateEngineSwitch({ status, ...patch });
    if (engineSwitchTimerRef.current !== null) window.clearTimeout(engineSwitchTimerRef.current);
    if (status === "success" || status === "failure" || status === "config" || status === "same") {
      if (engineSwitchFallbackTimerRef.current !== null) {
        window.clearTimeout(engineSwitchFallbackTimerRef.current);
        engineSwitchFallbackTimerRef.current = null;
      }
      if (engineSwitchWatchdogRef.current !== null) {
        window.clearTimeout(engineSwitchWatchdogRef.current);
        engineSwitchWatchdogRef.current = null;
      }
    }
    if (status === "config") engineSwitchTargetRef.current = null;
    if (status === "failure" || status === "config") setEngineSwitchMinimizedState(false);
    if (status === "success" || status === "same") {
      const settledTarget = engineSwitchTargetRef.current;
      if (engineSwitchMinimizedRef.current && status === "success" && settledTarget) {
        onToast(`${aiEngineChoiceLabel(settledTarget)} 已就绪`);
      }
      engineSwitchTimerRef.current = window.setTimeout(() => {
        setEngineSwitch((current) => (current?.id === id ? null : current));
        setEngineSwitchMinimizedState(false);
        if (engineSwitchIdRef.current === id) engineSwitchTargetRef.current = null;
        engineSwitchTimerRef.current = null;
      }, 700);
    }
  }, [onToast, setEngineSwitchMinimizedState, updateEngineSwitch]);

  const armEngineSwitchWatchdog = useCallback((id: number, value: AiEngineChoice, phase: "loading" | "download" = "loading") => {
    if (engineSwitchWatchdogRef.current !== null) window.clearTimeout(engineSwitchWatchdogRef.current);
    const waitMs = phase === "download" ? 120_000 : value === "kata" ? (isTauri() ? 180_000 : 90_000) : 35_000;
    engineSwitchWatchdogRef.current = window.setTimeout(() => {
      if (engineSwitchIdRef.current === id) {
        settleEngineSwitch("failure", {
          error: phase === "download" ? "引擎资源准备超时" : "引擎就绪确认超时，可关闭此窗口后重试",
          canCancel: false,
        });
      }
      engineSwitchWatchdogRef.current = null;
    }, waitMs);
  }, [settleEngineSwitch]);

  const askEngineFallback = useCallback((error: string, options: { retry?: () => void; fallback?: () => void }) => {
    const id = ++engineSwitchIdRef.current;
    engineSwitchStatusRef.current = "failure";
    setEngineSwitchMinimizedState(false);
    setEngineSwitch({
      id, from: "kata", to: "kata", channel: engineSwitchChannelFor("kata"),
      status: "failure", percent: 0, phase: "", error, canCancel: true,
      retryAction: options.retry, fallbackAction: options.fallback, fallbackLabel: "改用 rapfi 继续",
    });
  }, [setEngineSwitchMinimizedState]);

  const handleEngineLoadingEvent = useCallback((event: { engine?: string; percent?: number; label?: string; detail?: string; phase?: string; done?: boolean }) => {
    const target = engineSwitchTargetRef.current;
    if (target && ((target === "kata" && event.engine && event.engine !== "kata")
      || (target !== "kata" && event.engine === "kata")
      || (target === "ikatago" && event.engine && event.engine !== "ikatago")
      || (target !== "ikatago" && event.engine === "ikatago"))) return;
    // KataGo 进度消息是主线程事件 + worker 转发两条路并行到达的：进程已经
    // GTP ready 之后，worker 转发队列里可能还压着一条旧的「Loaded model 94%」。
    // 就绪后不再接受非完成态的加载进度，免得刚清空的进度条又被写回 94% 卡死。
    if (event.engine === "kata" && !event.done && isKataProcessReady()) return;
    const percent = Number(event.percent) || 0;
    const current = engineLoadStore.getSnapshot();
    // 原生桥已发布新阶段时，忽略 worker 队列里较早的进度。
    if (event.engine === "kata" && !event.done && current?.engine === "kata"
      && current.phase !== "error" && percent < current.percent) return;
    engineLoadStore.publish(event.done ? null : {
      percent,
      label: String(event.label || ""),
      engine: event.engine ?? current?.engine,
      phase: (event.phase as typeof current extends { phase?: infer P } ? P : never) ?? current?.phase,
      detail: event.detail ?? current?.detail,
    });
    if (!engineSwitchTargetRef.current) return;
    if (String(event.label || "").includes("调优") && engineSwitchWatchdogRef.current !== null && engineSwitchTargetRef.current === "kata") {
      armEngineSwitchWatchdog(engineSwitchIdRef.current, "kata", "loading");
    }
    if (event.done) updateEngineSwitch({ percent, phase: String(event.label || "等待引擎就绪确认") });
    else updateEngineSwitch({ status: "loading", percent, phase: String(event.label || "正在准备引擎…") });
  }, [armEngineSwitchWatchdog, updateEngineSwitch]);

  const handleEngineReadyEvent = useCallback((variant: string | undefined, requestedChoice: AiEngineChoice) => {
    if (!variant) return;
    const target = engineSwitchTargetRef.current;
    if (!target || target !== requestedChoice) return;
    const matches = target === "kata" ? variant === "kata" : target === "ikatago" ? variant === "ikatago" : variant !== "kata" && variant !== "ikatago";
    if (matches) {
      if (engineSwitchFallbackTimerRef.current !== null) {
        window.clearTimeout(engineSwitchFallbackTimerRef.current);
        engineSwitchFallbackTimerRef.current = null;
      }
      settleEngineSwitch("success", { percent: 100, phase: "引擎已经接管棋局" });
      return;
    }
    if ((target === "kata" || target === "ikatago") && variant !== "kata" && variant !== "ikatago") {
      updateEngineSwitch({ phase: `${aiEngineChoiceLabel(target)} 正在冷启动…`, percent: 100 });
      if (engineSwitchFallbackTimerRef.current !== null) window.clearTimeout(engineSwitchFallbackTimerRef.current);
      const id = engineSwitchIdRef.current;
      engineSwitchFallbackTimerRef.current = window.setTimeout(() => {
        engineSwitchFallbackTimerRef.current = null;
        if (engineSwitchIdRef.current !== id) return;
        if (engineSwitchStatusRef.current === "success" || engineSwitchStatusRef.current === "same") return;
        settleEngineSwitch("failure", {
          error: `${aiEngineChoiceLabel(target)} 未能就绪，当前已启用本机 Rapfi 备用引擎`, canCancel: false,
        });
      }, ENGINE_SWITCH_FALLBACK_GRACE_MS);
    }
  }, [settleEngineSwitch, updateEngineSwitch]);

  const dismissEngineSwitch = useCallback(() => {
    if (engineSwitchWatchdogRef.current !== null) {
      window.clearTimeout(engineSwitchWatchdogRef.current);
      engineSwitchWatchdogRef.current = null;
    }
    setEngineSwitch(null);
    setEngineSwitchMinimizedState(false);
    engineSwitchTargetRef.current = null;
  }, [setEngineSwitchMinimizedState]);

  return {
    engineSwitch,
    setEngineSwitch,
    engineSwitchMinimized,
    setEngineSwitchMinimizedState,
    engineSwitchIdRef,
    engineSwitchTargetRef,
    engineSwitchStatusRef,
    engineSwitchTimerRef,
    engineSwitchWatchdogRef,
    engineSwitchFallbackTimerRef,
    engineSwitchStartRef,
    updateEngineSwitch,
    settleEngineSwitch,
    armEngineSwitchWatchdog,
    askEngineFallback,
    handleEngineLoadingEvent,
    handleEngineReadyEvent,
    dismissEngineSwitch,
  };
}
