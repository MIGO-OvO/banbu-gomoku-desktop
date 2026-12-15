// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { isTauri, platformLabel } from "./runtime";

describe("platform runtime", () => {
  afterEach(() => {
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });

  it("detects web vs tauri desktop runtime cleanly", () => {
    expect(isTauri()).toBe(false);
    expect(platformLabel()).toBe("网页版");

    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { metadata: {} };
    expect(isTauri()).toBe(true);
    expect(platformLabel()).toContain("Windows 桌面版");
  });
});
