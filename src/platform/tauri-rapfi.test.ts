import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTauriRapfiApi, ponderRapfi } from "./tauri-engine-bridge";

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

  it("reuses the live process and only accepts a reply from the final principal variation", async () => {
    const api = createTauriRapfiApi();
    await api.start();
    const receive = vi.fn();
    api.addListener("stdout", receive);
    const done = vi.fn();
    ponderRapfi(commands, done);
    await vi.waitFor(() => expect(outputs).toHaveLength(1));
    outputs[0](["INFO BESTLINE 7,6 7,5 8,4", "BESTMOVE 7,6"]);
    expect(done).toHaveBeenCalledWith("7,6", "7,5");
    ponderRapfi(commands, done);
    await vi.waitFor(() => expect(outputs).toHaveLength(2));
    outputs[1](["INFO BESTLINE 7,6 7,5", "BESTMOVE 8,8"]);
    expect(done).toHaveBeenLastCalledWith("8,8", undefined);
    expect(receive).not.toHaveBeenCalled();
    expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(["rapfi_start", "rapfi_search", "rapfi_search"]);
  });

  it("never lets background work preempt a foreground search or leak late output", async () => {
    const api = createTauriRapfiApi();
    const done = vi.fn();
    const cancel = ponderRapfi(commands, done);
    await vi.waitFor(() => expect(outputs).toHaveLength(1));
    await search(api);
    cancel();
    outputs[0](["BESTMOVE 3,3"]);
    expect(done).not.toHaveBeenCalled();
    ponderRapfi(commands, done);
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith(null));
    expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(["rapfi_start", "rapfi_search", "rapfi_search"]);
    outputs[1](["BESTMOVE 4,4"]);
  });

  it("rechecks the native process after a failed request or prediction", async () => {
    const api = createTauriRapfiApi();
    await api.start();
    invoke.mockRejectedValueOnce(new Error("stream closed"));
    await expect(search(api)).rejects.toThrow("stream closed");
    const done = vi.fn();
    ponderRapfi(commands, done);
    await vi.waitFor(() => expect(outputs).toHaveLength(2));
    outputs[1](null);
    expect(done).toHaveBeenCalledWith(null, undefined);
    ponderRapfi(commands, done);
    await vi.waitFor(() => expect(outputs).toHaveLength(3));
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "rapfi_start")).toHaveLength(3);
  });

  it("cancels only the pending prediction and drains it before the next request", async () => {
    const done = vi.fn();
    const cancel = ponderRapfi(commands, done);
    await vi.waitFor(() => expect(outputs).toHaveLength(1));
    cancel();
    await search(createTauriRapfiApi());
    outputs[0](["BESTMOVE 3,3"]);
    expect(done).not.toHaveBeenCalled();
    expect(invoke.mock.calls.map(([cmd]) => cmd)).toEqual(["rapfi_start", "rapfi_search", "rapfi_cancel", "rapfi_search"]);
  });
});
