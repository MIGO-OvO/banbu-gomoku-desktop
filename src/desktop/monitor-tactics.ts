import { otherPlayer } from "../game";
import type { Cell, Player, Position, RuleSet } from "../types";

type Choice = { move: Position; reason: string; ends?: Position[] };

// 自由五子棋中，五格内有三子时，落在任一空点都会让另一点成为成五点。
// 同一落点的成五点按坐标去重，避免把共用一个防点的两条线算成双杀。
function threats(board: Cell[][], player: Player) {
  const size = board.length;
  const wins = new Set<number>();
  const fours = new Map<number, Set<number>>();
  function add(move: number, end: number) {
    if (!fours.has(move)) fours.set(move, new Set());
    fours.get(move)!.add(end);
  }
  for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) {
      if (board[r + dr * 4]?.[c + dc * 4] === undefined) continue;
      let first = -1, second = -1;
      let i = 0;
      for (; i < 5; i++) {
        const row = r + dr * i, col = c + dc * i;
        const stone = board[row][col];
        if (stone === player) continue;
        if (stone || second >= 0) break;
        if (first < 0) first = row * size + col;
        else second = row * size + col;
      }
      if (i < 5 || first < 0) continue;
      if (second < 0) wins.add(first);
      else { add(first, second); add(second, first); }
    }
  }
  return { wins, fours, forks: [...fours].filter(([, ends]) => ends.size >= 2) };
}

export function monitorTactics(board: Cell[][], player: Player, rule: RuleSet): Choice[] {
  if (rule !== "freestyle") return [];
  const point = (id: number) => ({ row: Math.floor(id / board.length), col: id % board.length });
  const fork = ([id, targets]: [number, Set<number>]) => {
    const move = point(id), ends = [...targets].map(point);
    const [a, b] = ends;
    const dr = a.row - b.row, dc = a.col - b.col;
    const straight = ends.length === 2 && Math.max(Math.abs(dr), Math.abs(dc)) === 5 &&
      dr * (a.col - move.col) === dc * (a.row - move.row);
    return { move, ends, reason: straight ? "活四" : "双杀" };
  };
  const own = threats(board, player);
  if (own.wins.size) return [...own.wins].map(id => ({ move: point(id), reason: "成五" }));
  const enemy = threats(board, otherPlayer(player));
  if (enemy.wins.size) return [...enemy.wins].map(id => ({
    move: point(id), reason: enemy.wins.size === 1 ? "挡四" : "无法全挡",
  }));
  if (own.forks.length) return own.forks.map(fork);
  if (!enemy.forks.length) return [];

  // 必须同时化解每个双杀。可占据起手点，或在仅有两个成五点时封住其中一个。
  const [first, ends] = enemy.forks[0];
  const defenses = [first, ...ends].filter(id => enemy.forks.every(([move, targets]) =>
    id === move || (targets.size === 2 && targets.has(id))));
  if (!defenses.length) return [];
  const reason = enemy.forks.every(entry => fork(entry).reason === "活四") ? "防活四" : "防双杀";
  const choices = defenses.map(id => ({ move: point(id), reason }));
  // 保留引擎的先手冲四，除非对手挡四的同时就能形成双杀。
  for (const [id, targets] of own.fours) {
    const [reply] = targets;
    const counter = enemy.fours.get(reply);
    if (counter && counter.size - Number(counter.has(id)) >= 2) continue;
    choices.push({ move: point(id), reason: "冲四" });
  }
  return choices;
}

export function selectMonitorMove(choices: Choice[], suggested: Position | null): Choice | null {
  return choices.find(({ move }) => move.row === suggested?.row && move.col === suggested.col)
    ?? choices[0] ?? (suggested && { move: suggested, reason: "" });
}
