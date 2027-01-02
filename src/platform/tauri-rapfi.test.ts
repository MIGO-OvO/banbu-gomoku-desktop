import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTauriRapfiApi } from "./tauri-engine-bridge";

const { invoke, outputs } = vi.hoisted(() => ({
  invoke: vi.fn(async (_cmd: string, _args?: unknown) => undefined),
  outputs: [] as Array<(lines: string[] | null) => void>,
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke,
  Channel: class {
    constructor(receive: (lines: string[] | null) => void) { outputs.push(receive); }
  },
}));

const commands = ["START 15", "INFO RULE 2", "INFO THREAD_NUM 8", "INFO TIMEOUT_TURN 500",
  "INFO MAX_DEPTH 96", "INFO SHOW_DETAIL 2", "YXBOARD 7,7,1 DONE", "YXNBEST 3"];
const search = (api: ReturnType<typeof createTauriRapfiApi>) =>
  Promise.all(commands.map((line) => api.write({ line })));

describe("Rapfi desktop IPC", () => {
  beforeEach(async () => {
    await createTauriRapfiApi().stop();
    invoke.mockClear();
    outputs.length = 0;
  });

  it("batches each board and ignores the previous search's trailing moves", async () => {
    const api = createTauriRapfiApi();
    const receive = vi.fn();
    api.addListener("stdout", receive);
    await search(api);
    expect(invoke).toHaveBeenCalledWith("rapfi_search", expect.objectContaining({ commands }));
    await Promise.all([api.write({ line: "YXSTOP" }), search(api)]);
    expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(["rapfi_search", "rapfi_cancel", "rapfi_search"]);
    outputs[0](["BESTMOVE 1,1"]);
    outputs[1](["OK", "BESTMOVE 6,7"]);
    expect(receive.mock.calls).toEqual([[{ line: "OK" }], [{ line: "BESTMOVE 6,7" }]]);
  });

  it("detaching an old worker cannot stop a different worker's search", async () => {
    const old = createTauriRapfiApi();
    const current = createTauriRapfiApi();
    const subscription = old.addListener("stdout", vi.fn());
    await search(old);
    await search(current);
    await subscription.remove();
    expect(invoke).toHaveBeenCalledTimes(2);
    await current.addListener("stdout", vi.fn()).remove();
    expect(invoke).toHaveBeenLastCalledWith("rapfi_cancel");
  });

  it("reports an unexpected EOF and ignores intentional shutdown", async () => {
    const api = createTauriRapfiApi();
    const exit = vi.fn();
    api.addListener("exit", exit);
    await search(api);
    outputs[0](null);
    expect(exit).toHaveBeenCalledWith({ code: -1 });
    await search(api);
    await createTauriRapfiApi().stop();
    outputs[1](null);
    expect(exit).toHaveBeenCalledTimes(1);
  });
});
