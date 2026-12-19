import { useSyncExternalStore } from "react";
import type { Player, Position } from "../../types";

export interface HoverPreviewState {
  contextKey: string;
  row: number;
  col: number;
  principalVariation?: Array<Position & { player: Player }>;
}

let snapshot: HoverPreviewState | null = null;
const listeners = new Set<() => void>();

/** Zero-re-render store for hovering candidate moves to preview their PV on the board. */
export const analysisHoverStore = {
  getSnapshot: () => snapshot,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  set: (next: HoverPreviewState | null) => {
    if (
      snapshot?.contextKey === next?.contextKey
      && snapshot?.row === next?.row
      && snapshot?.col === next?.col
    ) return;
    snapshot = next;
    listeners.forEach((l) => l());
  },
  clear: () => {
    if (snapshot === null) return;
    snapshot = null;
    listeners.forEach((l) => l());
  },
};

export const useAnalysisHoverPreview = () =>
  useSyncExternalStore(
    analysisHoverStore.subscribe,
    analysisHoverStore.getSnapshot,
    analysisHoverStore.getSnapshot,
  );
