import { recognizeBoardImage, type BoardRoi, type ImageRecognitionResult } from "../image-recognition";

export interface MonitorFrame {
  file: File;
  width: number;
  height: number;
  roi: BoardRoi | null;
  yanyun: boolean;
}

export type MonitorResult = { result: ImageRecognitionResult } | { error: string };

let previous: ImageRecognitionResult | undefined;
let yanyunOnly = false;
let pending: string | undefined;

self.onmessage = async ({ data }: MessageEvent<MonitorFrame>) => {
  const { file, width, height, roi, yanyun } = data;
  try {
    const knownGrid = previous?.imageWidth === width && previous.imageHeight === height ? previous.grid : null;
    const result = await recognizeBoardImage(file, 15, {
      live: true, skipMoveOrder: true, knownGrid, roi: roi ?? undefined, yanyunOnly: yanyun || yanyunOnly,
    });
    if (result.boardStyle === "yanyun") {
      yanyunOnly = true;
      const cells = result.board.flat();
      const balance = cells.reduce((n, cell) => n + (cell === "black" ? 1 : cell === "white" ? -1 : 0), 0);
      if (balance !== 0 && balance !== 1) throw new Error("黑白子数不符，等待下一帧");
      // 正常落子立即同步。已有棋子消失或变色时，连续两帧相同才接受悔棋或新局。
      if (previous?.boardStyle === "yanyun" && previous.board.some((row, r) =>
        row.some((cell, c) => cell && cell !== result.board[r][c]))) {
        const key = cells.join(",");
        if (pending !== key) {
          pending = key;
          self.postMessage({ retry: true });
          return;
        }
      }
    }
    pending = undefined;
    previous = result;
    self.postMessage({ result } satisfies MonitorResult);
  } catch (error) {
    pending = undefined;
    previous = undefined;
    self.postMessage({ error: error instanceof Error ? error.message : "无法识别棋盘" } satisfies MonitorResult);
  }
};
