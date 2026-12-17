import { useSyncExternalStore } from "react";

export type EngineLoadPhase =
  | "probing"
  | "preparing"
  | "starting"
  | "loading-model"
  | "tuning-opencl"
  | "ready"
  | "error";

export interface EngineLoadSnapshot {
  percent: number;
  label: string;
  phase?: EngineLoadPhase;
  engine?: string;
  detail?: string;
  startedAt?: number;
  error?: string;
}

let currentLoad: EngineLoadSnapshot | null = null;
let lastActivityAt = 0;
const listeners = new Set<() => void>();

export const engineLoadStore = {
  getSnapshot: () => currentLoad,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  publish: (next: EngineLoadSnapshot | null) => {
    // 任何进度/清空调用都算一次「引擎仍有动静」：App 的卡死看门狗据此判断
    // 进度条是不是已经很久没更新（停在 94% 之类的死状态）。
    lastActivityAt = Date.now();
    const resolved: EngineLoadSnapshot | null = next
      ? {
          ...next,
          startedAt: next.startedAt ?? currentLoad?.startedAt ?? Date.now(),
        }
      : null;
    if (
      currentLoad === resolved
      || (currentLoad && resolved
        && currentLoad.percent === resolved.percent
        && currentLoad.label === resolved.label
        && currentLoad.phase === resolved.phase
        && currentLoad.engine === resolved.engine
        && currentLoad.detail === resolved.detail
        && currentLoad.error === resolved.error)
    ) {
      return;
    }
    currentLoad = resolved;
    listeners.forEach((listener) => listener());
  },
  clear: () => {
    lastActivityAt = Date.now();
    engineLoadStore.publish(null);
  },
  lastActivityAt: () => lastActivityAt,
};

export const useEngineLoadState = () =>
  useSyncExternalStore(
    engineLoadStore.subscribe,
    engineLoadStore.getSnapshot,
    engineLoadStore.getSnapshot,
  );
