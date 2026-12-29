import { recognizeBoardImage, type BoardRoi, type ImageRecognitionResult } from "../image-recognition";

export interface MonitorFrame {
  file: File;
  width: number;
  height: number;
  roi: BoardRoi | null;
}

export type MonitorResult = { result: ImageRecognitionResult } | { error: string };

let previous: ImageRecognitionResult | undefined;

self.onmessage = async ({ data }: MessageEvent<MonitorFrame>) => {
  const { file, width, height, roi } = data;
  try {
    const knownGrid = previous?.imageWidth === width && previous.imageHeight === height ? previous.grid : null;
    previous = await recognizeBoardImage(file, 15, {
      live: true, skipMoveOrder: true, knownGrid, roi: roi ?? undefined,
    });
    self.postMessage({ result: previous } satisfies MonitorResult);
  } catch (error) {
    previous = undefined;
    self.postMessage({ error: error instanceof Error ? error.message : "无法识别棋盘" } satisfies MonitorResult);
  }
};
