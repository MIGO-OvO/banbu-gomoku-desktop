// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { engineLoadStore } from "./engine-load-store";
import { useEngineSwitch } from "./useEngineSwitch";

describe("useEngineSwitch", () => {
  let root: Root | null = null;
  let container: HTMLDivElement | null = null;

  afterEach(() => {
    vi.useRealTimers();
    act(() => root?.unmount());
    container?.remove();
    engineLoadStore.clear();
    root = null;
    container = null;
  });

  const mount = (onToast = vi.fn()) => {
    let api!: ReturnType<typeof useEngineSwitch>;
    function Harness() {
      api = useEngineSwitch({ onToast });
      return null;
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    act(() => {
      root = createRoot(container!);
      root.render(createElement(Harness));
    });
    return { getApi: () => api, onToast };
  };

  it("支持后台最小化加载并在就绪后发送 Toast 通知", () => {
    vi.useFakeTimers();
    const { getApi, onToast } = mount();

    act(() => {
      const id = ++getApi().engineSwitchIdRef.current;
      getApi().engineSwitchTargetRef.current = "kata";
      getApi().engineSwitchStatusRef.current = "loading";
      getApi().setEngineSwitch({
        id,
        from: "strong",
        to: "kata",
        channel: "local",
        status: "loading",
        percent: 10,
        canCancel: false,
      });
      getApi().setEngineSwitchMinimizedState(true);
      getApi().handleEngineLoadingEvent({ engine: "kata", percent: 65, label: "首次 OpenCL 显卡调优中" });
      getApi().handleEngineLoadingEvent({ engine: "kata", percent: 30, label: "正在启动" });
    });

    expect(getApi().engineSwitchMinimized).toBe(true);
    expect(engineLoadStore.getSnapshot()?.percent).toBe(65);

    act(() => {
      getApi().handleEngineReadyEvent("kata", "kata");
    });
    expect(onToast).toHaveBeenCalledWith("KataGo 已就绪");

    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(getApi().engineSwitch).toBeNull();
  });

  it("失败时暴露重试与改用 rapfi 回调", () => {
    const { getApi } = mount();
    const retry = vi.fn();
    const fallback = vi.fn();
    act(() => {
      getApi().askEngineFallback("KataGo 启动失败", { retry, fallback });
    });
    expect(getApi().engineSwitch?.status).toBe("failure");
    expect(getApi().engineSwitch?.fallbackLabel).toBe("改用 rapfi 继续");
  });
});
