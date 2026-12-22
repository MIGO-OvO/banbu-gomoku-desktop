import { afterEach, describe, expect, it } from "vitest";
import { engineLoadStore } from "./engine-load-store";
import { parseKataStderrProgress, resetKataTuningProgress } from "./native-engine";

describe("desktop engine load progress", () => {
  afterEach(() => {
    engineLoadStore.clear();
    resetKataTuningProgress();
  });

  it("preserves startedAt across consecutive loading phases and clears cleanly", () => {
    engineLoadStore.publish({
      engine: "kata",
      phase: "probing",
      percent: 6,
      label: "正在探测本地 KataGo 引擎与显卡…",
      startedAt: 1000,
    });
    expect(engineLoadStore.getSnapshot()?.startedAt).toBe(1000);

    engineLoadStore.publish({
      engine: "kata",
      phase: "tuning-opencl",
      percent: 45,
      label: "首次 OpenCL 显卡调优 (2/6)",
    });
    expect(engineLoadStore.getSnapshot()?.startedAt).toBe(1000);
    expect(engineLoadStore.getSnapshot()?.phase).toBe("tuning-opencl");

    engineLoadStore.clear();
    expect(engineLoadStore.getSnapshot()).toBeNull();
  });

  it("does not mistake a cached tuning file for a new tuning run", () => {
    expect(parseKataStderrProgress("Loaded tuning parameters from: C:/KataGoData/opencltuning/tune11_gpugfx1201_x20_y20_c384_mv102.txt")).toBeNull();
  });

  it("parses real KataGo OpenCL tuning stderr lines into granular progress", () => {
    expect(parseKataStderrProgress("KataGo v1.12.4")).toMatchObject({ phase: "model", percent: 34 });
    const stage1 = parseKataStderrProgress("Tuning xGemmDirect for 1x1 convolutions and matrix mult");
    expect(stage1).toMatchObject({ phase: "tuning", percent: 36 });
    const iter1 = parseKataStderrProgress("Tuning 28/55 Calls/sec 6836.09");
    expect(iter1?.phase).toBe("tuning");
    expect(iter1?.label).toContain("1/6");
    expect(iter1?.percent).toBeGreaterThan(36);

    const stage6 = parseKataStderrProgress("Tuning global pooling strides");
    expect(stage6?.label).toContain("6/6");
    const iter6 = parseKataStderrProgress("Tuning 100/104 ...");
    expect(iter6?.percent).toBeLessThanOrEqual(90);
    expect(iter6?.percent).toBeGreaterThan(80);

    expect(parseKataStderrProgress("Loaded model foo.bin.gz")).toMatchObject({ phase: "loaded-model", percent: 94 });
    expect(parseKataStderrProgress("GTP ready, beginning main protocol loop")).toMatchObject({ phase: "ready" });
  });
});
