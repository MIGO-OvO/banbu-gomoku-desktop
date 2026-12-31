import { describe, expect, it } from "vitest";
import { coordinateName, emptyBoard, parseCoordinate } from "../game";
import { createMonitorPosition, trackMonitorPosition } from "./monitor-position";
import { monitorTactics, selectMonitorMove } from "./monitor-tactics";

function boardOf(black: string, white = "") {
  const board = emptyBoard(15);
  for (const player of ["black", "white"] as const) {
    for (const coord of (player === "black" ? black : white).split(" ").filter(Boolean)) {
      const { row, col } = parseCoordinate(coord)!;
      board[row][col] = player;
    }
  }
  return board;
}

const first = boardOf(
  "H12 H11 I11 I10 J10 I9 J9 K9 H8 I8 J8 G7 J7",
  "G13 I12 J11 K11 E10 G10 H9 G8 L8 I7 F6 J6",
);
const second = boardOf(
  "I13 E12 H12 L12 F11 G11 H11 I11 L11 M11 F10 I10 J10 K10 L10 I9 J9 K9 H8 I8 J8 G7 J7 K7 L6",
  "J14 G13 G12 I12 M12 N12 E11 J11 K11 E10 G10 H10 M10 E9 H9 M9 G8 K8 L8 H7 I7 F6 J6 M5",
);
const position = (board: ReturnType<typeof boardOf>) => createMonitorPosition(board, "燕云", "freestyle");

describe("自由五子棋监控攻防", () => {
  it("第 25 手后只有 G12、K8 能同时防住两种活四，保留引擎给出的有效防点", () => {
    const choices = monitorTactics(first, position(first).nextPlayer, "freestyle");
    expect(choices.map(c => coordinateName(c.move)).sort()).toEqual(["G12", "K8"]);
    for (const suggestion of [null, parseCoordinate("F11"), parseCoordinate("G9")]) {
      expect(selectMonitorMove(choices, suggestion)).toEqual(choices[0]);
    }
    for (const move of ["G12", "K8"]) {
      expect(selectMonitorMove(choices, parseCoordinate(move))).toEqual({ move: parseCoordinate(move), reason: "防活四" });
    }
  });

  it("第 49 手后 F9 造活四，D11 和 I6 均可赢，优先于防守", () => {
    const choices = monitorTactics(second, position(second).nextPlayer, "freestyle");
    const best = selectMonitorMove(choices, parseCoordinate("L13"));
    expect(best).toMatchObject({ move: parseCoordinate("F9"), reason: "活四" });
    expect(best?.ends?.map(p => coordinateName(p)).sort()).toEqual(["D11", "I6"]);
  });

  it("能直接赢时先成五，否则先堵对手的成五点，断四也要堵", () => {
    const board = boardOf("D8 E8 G8 H8", "D7 E7 F7 G7");
    expect(monitorTactics(board, "black", "freestyle")).toEqual([{ move: parseCoordinate("F8"), reason: "成五" }]);
    board[8][6] = null;
    expect(monitorTactics(board, "white", "freestyle")).toEqual([{ move: parseCoordinate("F8"), reason: "挡四" }]);
  });

  it("保留冲四反击，普通局面和有禁手的规则交给引擎", () => {
    const board = boardOf("F8 G8 H8 A1", "B1 C1 D1");
    const move = parseCoordinate("E1");
    expect(selectMonitorMove(monitorTactics(board, "white", "freestyle"), move)).toEqual({ move, reason: "冲四" });
    expect(monitorTactics(boardOf("H8"), "white", "freestyle")).toEqual([]);
    for (const rule of ["renju", "standard"] as const) expect(monitorTactics(first, "white", rule)).toEqual([]);
    expect(selectMonitorMove([], move)?.move).toEqual(move);
    expect(selectMonitorMove([], null)).toBeNull();
  });

  it("区分两个方向的双杀和长连中重复的同一成五点", () => {
    const fork = monitorTactics(boardOf("E8 F8 I8 H5 H6 H9"), "black", "freestyle");
    const best = selectMonitorMove(fork, parseCoordinate("H8"));
    expect(best?.reason).toBe("双杀");
    expect(best?.ends?.map(p => coordinateName(p)).sort()).toEqual(["G8", "H7"]);
    const overline = monitorTactics(boardOf("A8 B8 C8 E8 F8"), "black", "freestyle");
    expect(overline).toEqual([{ move: parseCoordinate("D8"), reason: "成五" }]);
  });
});

describe("连续监控的落子顺序", () => {
  it("记住实际新增的末手，跳帧、换局和棋子变色后丢弃旧顺序", () => {
    let current = position(boardOf("H8", "I8"));
    current = trackMonitorPosition(current, position(boardOf("A15 H8", "I8")))!;
    current = trackMonitorPosition(current, position(boardOf("A15 H8", "B15 I8")))!;
    expect(current.moves.map(p => coordinateName(p))).toEqual(["H8", "I8", "A15", "B15"]);
    for (const next of [position(first), position(boardOf("")), position(boardOf("A15 I8 H9", "B15 H8"))]) {
      expect(trackMonitorPosition(current, next)).toBe(next);
    }
    expect(trackMonitorPosition(current, null)).toBeNull();
    expect(trackMonitorPosition(null, position(second))?.moves).toHaveLength(49);
  });
});
