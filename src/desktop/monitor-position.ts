import { createDocument, winningLinesAt } from "../game";
import { positionKey } from "../position-search";
import type { Cell, Player, Position, RuleSet } from "../types";

export function createMonitorPosition(board: Cell[][], title: string, rule: RuleSet) {
  const viewDocument = createDocument(title, board.length);
  viewDocument.metadata.rule = rule;
  const currentId = viewDocument.rootId;
  const black: Position[] = [], white: Position[] = [];
  board.forEach((row, r) => row.forEach((player, c) => {
    if (player) (player === "black" ? black : white).push({ row: r, col: c });
  }));
  const nextPlayer: Player = black.length > white.length ? "white" : "black";
  viewDocument.nodes[currentId].setup = { black, white, empty: [], nextPlayer };

  const stones = [...black, ...white];
  let winningLines: Position[][] = [];
  for (const stone of stones) {
    winningLines = winningLinesAt(board, stone, rule);
    if (winningLines.length) break;
  }
  const winner = winningLines[0]?.[0];
  const message = winner ? `${board[winner.row][winner.col] === "black" ? "黑" : "白"}棋已连五`
    : stones.length === board.length ** 2 ? "棋盘已满"
    : black.length !== white.length && black.length !== white.length + 1 ? "黑白子数不符，等待下一帧" : "";
  const currentPositionKey = `monitor:${rule}:${positionKey(board, nextPlayer, false)}`;
  return { viewDocument, currentId, board, nextPlayer, currentPositionKey, winningLines, message };
}

export type MonitorPosition = ReturnType<typeof createMonitorPosition>;

// 每轮搜索单独计时。先等首选重复出现，之后只跟随持续领先的点，终局结果直接显示。
export function createMonitorMoveFilter() {
  let firstAt: number | undefined;
  let pending = "", shown = "", since = 0;
  return (move: Position, now: number) => {
    const key = `${move.row},${move.col}`;
    firstAt ??= now;
    const changed = pending !== key;
    if (changed) {
      pending = key;
      since = now;
    }
    if (key === shown) return true;
    if (shown ? now - since < 600 : changed && now - firstAt < 350) return false;
    shown = key;
    return true;
  };
}
