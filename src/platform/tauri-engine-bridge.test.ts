import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { createTauriKataApi } from "./tauri-engine-bridge";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

it("桌面摆子按序写入，搜索等上一批完成后再发送", async () => {
  const api = createTauriKataApi();
  let release!: () => void;
  vi.mocked(invoke).mockReturnValueOnce(new Promise<void>(resolve => { release = resolve; }));
  const setup = api.write({ line: "clear_board" });
  await Promise.resolve();
  const play = api.write({ line: "play black H8" });
  const search = api.write({ line: "kata-genmove_analyze 10" });
  await Promise.resolve();
  expect(invoke).toHaveBeenCalledExactlyOnceWith("kata_write", { line: "clear_board" });
  release();
  await Promise.all([setup, play, search]);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(invoke).toHaveBeenLastCalledWith("kata_write", { line: "play black H8\nkata-genmove_analyze 10" });
});
