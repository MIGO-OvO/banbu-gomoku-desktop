import { createDocument, winningLinesAt } from "../game";
import { positionKey } from "../position-search";
import type { Cell, OpeningRule, Player, Position, RuleSet } from "../types";

export function createMonitorPosition(board: Cell[][], title: string, rule: RuleSet, opening: OpeningRule = "free") {
  const viewDocument = createDocument(title, board.length);
  viewDocument.metadata.rule = rule;
  viewDocument.metadata.openingRule = opening;
  const currentId = viewDocument.rootId;
  const black: Position[] = [], white: Position[] = [];
  board.forEach((row, r) => row.forEach((player, c) => {
    if (player) (player === "black" ? black : white).push({ row: r, col: c });
  }));
  const nextPlayer: Player = black.length > white.length ? "white" : "black";
  viewDocument.nodes[currentId].setup = { black, white, empty: [], nextPlayer };

  const stones = [...black.map(point => ({ ...point, player: "black" as const })),
    ...white.map(point => ({ ...point, player: "white" as const }))];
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
  return { viewDocument, currentId, board, nextPlayer, currentPositionKey, winningLines, message, moves: stones };
}

export type MonitorPosition = ReturnType<typeof createMonitorPosition> & { forced?: boolean };

// 连续看到的落子按实战顺序交给引擎。中途接入、换局或跳帧时，只使用本帧的摆子。
export function trackMonitorPosition(previous: MonitorPosition | null, current: MonitorPosition | null) {
  if (!previous || !current || previous.board.length !== current.board.length ||
    previous.moves.some(({ row, col, player }) => current.board[row][col] !== player)) return current;
  if (current.moves.length === previous.moves.length) return { ...current, moves: previous.moves };
  if (current.moves.length !== previous.moves.length + 1) return current;
  const added = current.moves.find(({ row, col }) => !previous.board[row][col]);
  if (!added || added.player !== previous.nextPlayer) return current;
  return { ...current, moves: [...previous.moves, added] };
}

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
