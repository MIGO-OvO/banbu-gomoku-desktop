import { useEffect, useState } from "react";
import { winningLinesAt } from "../game";
import { engineMemoryMbFor } from "../features/ai/engine-memory";
import { ponderRapfi } from "../platform/tauri-engine-bridge";
import type { Cell, Player, Position, RuleSet } from "../types";
import { legalMonitorMove } from "./monitor-settings";

export const monitorTimes = [500, 1000, 2000, 3000, 5000, 10000, 15000, 30000];

export function rapfiBudget(cores: number, requested: number, memory: number) {
  const limit = Math.min(cores, navigator.hardwareConcurrency || cores, 256);
  const auto = Math.max(1, Math.floor(limit * 0.75));
  const threads = requested === -1 ? limit : requested > 0 ? Math.min(limit, requested) : auto;
  const memoryMb = engineMemoryMbFor("strong", memory)!;
  const cap = engineMemoryMbFor("strong", 2048)!;
  const threadSteps = [...new Set([1, 2, 4, 6, 8, 12, 16, auto, limit])]
    .filter(n => n <= limit).sort((a, b) => a - b);
  const memorySteps = [64, 128, 256, 512, 1024, 2048].filter(n => n <= cap);
  return { auto, limit, threads, memoryMb, threadSteps, memorySteps };
}

export const nextBudget = (values: number[], value: number) => values.find(v => v > value) ?? values[0];

// 保留每方已观察到的落子顺序，避免引擎为静态摆子中的连续同色棋子补入虚拟停着。
export function alternatingMoves<T extends { player: Player }>(moves: T[]) {
  const black = moves.filter(m => m.player === "black");
  const white = moves.filter(m => m.player === "white");
  return black.flatMap((point, i) => white[i] ? [point, white[i]] : [point]);
}

export function rapfiBoard(board: Cell[][]) {
  const moves: (Position & { player: Player })[] = [];
  board.forEach((row, r) => row.forEach((stone, col) => {
    if (stone) moves.push({ row: r, col, player: stone });
  }));
  return alternatingMoves(moves).map(m => `${m.col},${board.length - 1 - m.row},${m.player === "black" ? 1 : 2}`).join(" ");
}

export function predictedBoard(board: Cell[][], player: Player, rule: RuleSet, move?: Position) {
  if (!move || !legalMonitorMove(board, player, rule, move)) return null;
  const next = board.map(row => row.slice());
  next[move.row][move.col] = player;
  return winningLinesAt(next, move, rule).length || !next.some(row => row.includes(null)) ? null : next;
}

export const ponderMs = (ms: number) => Math.min(3000, Math.max(1000, ms));

function point(coordinate: string) {
  const [col, y] = coordinate.split(",").map(Number);
  return { row: 14 - y, col };
}

export function predictedMoves(board: Cell[][], rule: RuleSet, coordinate: string, reply?: string) {
  const move = point(coordinate);
  const key = rapfiBoard(board);
  const result = new Map([[key, move]]);
  if (reply) {
    const next = predictedBoard(board, board.flat().filter(Boolean).length % 2 ? "white" : "black", rule, move);
    if (next) result.set(rapfiBoard(next), point(reply));
  }
  return result;
}

export function useRapfiPonder(
  target: Cell[][] | null, current: Cell[][] | null, rule: RuleSet, threads: number, memoryMb: number, timeMs: number, maxDepth: number,
) {
  const board = target && rapfiBoard(target);
  const actual = current && rapfiBoard(current);
  const [result, setResult] = useState<{ rule: RuleSet; moves: Map<string, Position> } | null>(null);
  const [running, setRunning] = useState(false);
  useEffect(() => {
    setResult(prev => actual && prev?.rule === rule && prev.moves.has(actual) ? prev : null);
  }, [actual, rule]);
  useEffect(() => {
    setRunning(false);
    if (!board) return;
    setResult(null);
    let cancel: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      setRunning(true);
      cancel = ponderRapfi([
        "START 15", `INFO RULE ${{ renju: 2, standard: 1, freestyle: 0 }[rule]}`,
        `INFO THREAD_NUM ${threads}`, `INFO MAX_MEMORY ${memoryMb * 1048576}`,
        `INFO TIMEOUT_TURN ${ponderMs(timeMs)}`, `INFO MAX_DEPTH ${maxDepth || 96}`,
        "INFO SHOW_DETAIL 2", `YXBOARD ${board} DONE`, "YXNBEST 1",
      ], (coordinate, reply) => {
        setRunning(false);
        if (coordinate) setResult({ rule, moves: predictedMoves(target, rule, coordinate, reply) });
      });
    }, 180);
    return () => { window.clearTimeout(timer); cancel?.(); };
  }, [board, rule, threads, memoryMb, timeMs, maxDepth]);
  const preview = actual && result?.rule === rule ? result.moves.get(actual) : null;
  return { running, preview };
}
