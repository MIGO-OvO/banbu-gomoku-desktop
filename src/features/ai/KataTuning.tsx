/**
 * KataGo 旗舰引擎的专属设置控件（与 rapfi 那套分开显示）。
 *
 * 四个地方共用同一份状态与同一套控件：设置页「分析」分区、分析面板、快捷中心、
 * 人机对战面板——切换引擎只是换掉这一块（rapfi 显示内存/多线程/线程数/DotProd，
 * 旗舰显示档位/线程/缓存/恢复默认），其余界面完全一致。
 *
 * 值经 kata-settings.applyKataSettings 写进引擎 cfg 并触发重启；
 * 重启编排（先取消在算请求再停进程）由 App 通过 setKataRestartHandler 注册。
 *
 * 「档位」是 2026-09-30 照搬「智子本地版」双引擎适配后新增的一格：它不进 cfg，
 * 而是让原生侧换一组「可执行文件 + 模型」（自带 ORT 蒸馏网 / 智子 Eigen 小网 /
 * 智子 ORT b24c256），写的是 engine.choice，同样靠重启进程生效。
 */
import { useEffect, useRef, useState } from "react";
import { RotateCcw, Sparkles, Upload } from "lucide-react";
import {
  KATA_BATCH_CHOICES,
  KATA_CACHE_CHOICES,
  KATA_DESKTOP_CACHE_CHOICES,
  KATA_DESKTOP_THREAD_CHOICES,
  KATA_THREAD_CHOICES,
  KATA_VISIT_CHOICES,
  applyKataSettings,
  loadKataSettings,
  resetKataSettings,
  restartKataEngine,
  subscribeKataSettings,
  type KataSettings,
} from "./kata-settings";
import {
  nativeKataGoInfo,
  nativeKataProfile,
  refreshNativeKataGoProbe,
  setNativeKataProfile,
} from "./native-engine";
import { isTauri } from "../../platform/runtime";
import { tauriImportKataModel, tauriSetKataBackend } from "../../platform/tauri-engine-bridge";

const KATA_PROFILE_CHOICES: ReadonlyArray<readonly [string, string]> = [
  ["own", "b10c128 小网"],
  ["zz", "b24c256 大网"],
];

const KATA_DESKTOP_PROFILE_CHOICES: ReadonlyArray<readonly [string, string]> = [
  ["zz", "b28c512 满血大网"],
  ["own", "b10c128 极速小网"],
];

/** rows 变体的标题行：一眼看到当前跑的是哪个网、多大。 */
const KATA_PROFILE_NET: Record<string, string> = {
  own: isTauri() ? "极速小网 b10c128 · 6.2MB" : "蒸馏小网 b10c128 · 3.4MB",
  zz: isTauri() ? "满血大网 b28c512 · 270MB" : "大网 b24c256 · 21.9MB",
};

export function KataTuning({ variant = "rows", onNotice }: { variant?: "panel" | "rows"; onNotice?: (message: string) => void }) {
  const desktop = isTauri();
  const [settings, setSettings] = useState<KataSettings>(loadKataSettings);
  const [profile, setProfile] = useState(() => nativeKataProfile().profile);
  const [probe, setProbe] = useState(() => nativeKataGoInfo());
  const availability = nativeKataProfile();
  const [busy, setBusy] = useState(false);
  const restartTimerRef = useRef<number | null>(null);
  useEffect(() => subscribeKataSettings(() => setSettings(loadKataSettings())), []);
  useEffect(() => () => {
    if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
  }, []);

  const scheduleDeferredRestart = () => {
    if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
    restartTimerRef.current = window.setTimeout(() => {
      restartTimerRef.current = null;
      restartKataEngine();
    }, 800);
  };

  const change = async (next: KataSettings) => {
    if (busy) return;
    const onlyVisitsChanged = next.maxVisits !== settings.maxVisits
      && next.threads === settings.threads
      && next.cachePower === settings.cachePower
      && next.batchSize === settings.batchSize
      && next.pondering === settings.pondering;
    setBusy(true);
    const ok = await applyKataSettings(next, { deferRestart: !onlyVisitsChanged });
    setBusy(false);
    if (!ok) {
      onNotice?.("KataGo 设置只在本机原生引擎就绪后生效");
      return;
    }
    if (onlyVisitsChanged) {
      onNotice?.("访问量上限已更新（下一手生效，无需重启引擎）");
      return;
    }
    scheduleDeferredRestart();
    onNotice?.(`KataGo 设置已保存（${next.threads} 线程 · 缓存 2^${next.cachePower}），即将自动应用`);
  };

  const reset = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await resetKataSettings();
    setBusy(false);
    onNotice?.(ok ? "KataGo 设置已恢复默认" : "KataGo 设置只在本机原生引擎就绪后生效");
  };

  const switchProfile = async (next: string) => {
    if (busy || next === profile) return;
    setBusy(true);
    const ok = await setNativeKataProfile(next);
    if (ok && desktop) setProbe(await refreshNativeKataGoProbe());
    setBusy(false);
    if (!ok) {
      onNotice?.("引擎档位只在本机原生引擎就绪后才能切换");
      return;
    }
    const available = next === "own" || next.startsWith("custom:") || availability.zzAvailable;
    setProfile(nativeKataProfile().profile);
    restartKataEngine();
    const choices = desktop ? KATA_DESKTOP_PROFILE_CHOICES : KATA_PROFILE_CHOICES;
    const label = choices.find(([value]) => value === next)?.[1]
      || probe?.models?.find((m) => m.id === next)?.name
      || next;
    onNotice?.(available ? `已切到「${label}」，引擎重启中` : `本机用不了「${label}」，已回落自带引擎`);
  };

  const switchBackend = async (next: "auto" | "opencl" | "cpu") => {
    if (busy || !desktop) return;
    setBusy(true);
    await tauriSetKataBackend(next);
    const refreshed = await refreshNativeKataGoProbe();
    setProbe(refreshed);
    setBusy(false);
    restartKataEngine();
    onNotice?.(`计算后端已切至「${next === "auto" ? "自动探测" : next === "opencl" ? "OpenCL GPU" : "CPU Eigen"}」，引擎重启中`);
  };

  const importCustomModel = async () => {
    if (busy || !desktop) return;
    const { open } = await import("@tauri-apps/plugin-dialog");
    const selected = await open({
      title: "选择 KataGo 权重文件（.bin.gz / .bin）",
      multiple: false,
      filters: [{ name: "KataGo 权重", extensions: ["gz", "bin"] }],
    });
    if (!selected || Array.isArray(selected)) return;
    setBusy(true);
    try {
      const entry = await tauriImportKataModel(selected);
      const refreshed = await refreshNativeKataGoProbe();
      setProbe(refreshed);
      setProfile(`custom:${entry.id}`);
      restartKataEngine();
      onNotice?.(`已导入自定义权重「${entry.name}」，引擎重启中`);
    } catch (error) {
      onNotice?.(`导入失败：${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const baseChoices = desktop ? KATA_DESKTOP_PROFILE_CHOICES : KATA_PROFILE_CHOICES;
  const customModels = desktop ? (probe?.models?.filter((m) => m.tier === "custom" && m.exists) ?? []) : [];
  const threadChoices = desktop ? KATA_DESKTOP_THREAD_CHOICES : KATA_THREAD_CHOICES;
  const cacheChoices = desktop ? KATA_DESKTOP_CACHE_CHOICES : KATA_CACHE_CHOICES;

  const profileSelect = (
    <select
      aria-label="引擎档位"
      title={baseChoices.find(([value]) => value === profile)?.[1] || probe?.models?.find((m) => m.id === profile)?.name || profile}
      value={profile}
      disabled={busy}
      onChange={(event) => { void switchProfile(event.target.value); }}
    >
      {baseChoices.map(([value, label]) => {
        const unavailable = value === "zz" && !availability.zzAvailable;
        return <option key={value} value={value}>{unavailable ? `${label}·本机不可用` : label}</option>;
      })}
      {customModels.map((model) => (
        <option key={model.id} value={model.id}>{`自定义 · ${model.name}`}</option>
      ))}
    </select>
  );
  const threadSelect = (
    <select
      aria-label="KataGo 线程数"
      title={`搜索线程 ${settings.threads}`}
      value={String(settings.threads)}
      disabled={busy}
      onChange={(event) => { void change({ ...settings, threads: Number(event.target.value) }); }}
    >
      {threadChoices.map((count) => <option key={count} value={count}>{String(count)}</option>)}
    </select>
  );
  const cacheSelect = (
    <select
      aria-label="KataGo 缓存"
      title={cacheChoices.find((option) => option.power === settings.cachePower)?.label}
      value={String(settings.cachePower)}
      disabled={busy}
      onChange={(event) => { void change({ ...settings, cachePower: Number(event.target.value) }); }}
    >
      {cacheChoices.map((option) => <option key={option.power} value={option.power}>{option.label}</option>)}
    </select>
  );

  const backendSelect = desktop ? (
    <select
      aria-label="KataGo 计算后端"
      title={probe?.activeBackend === "opencl" ? `OpenCL GPU${probe?.gpuName ? ` · ${probe.gpuName}` : ""}` : probe?.activeBackend === "cpu" ? "CPU (AVX2/Eigen)" : "自动（优先 GPU）"}
      value={probe?.backend ?? "auto"}
      disabled={busy}
      onChange={(event) => { void switchBackend(event.target.value as "auto" | "opencl" | "cpu"); }}
    >
      <option value="auto">自动（优先 GPU）</option>
      <option value="opencl" disabled={probe?.openclAvailable === false}>
        {probe?.openclAvailable === false ? "OpenCL GPU（未就绪）" : `OpenCL GPU${probe?.gpuName ? ` · ${probe.gpuName}` : ""}`}
      </option>
      <option value="cpu" disabled={probe?.cpuAvailable === false}>CPU (AVX2/Eigen)</option>
    </select>
  ) : null;

  const visitsSelect = desktop ? (
    <select
      aria-label="KataGo 访问量上限"
      title={KATA_VISIT_CHOICES.find((opt) => opt.visits === (settings.maxVisits ?? 0))?.label}
      value={String(settings.maxVisits ?? 0)}
      disabled={busy}
      onChange={(event) => { void change({ ...settings, maxVisits: Number(event.target.value) }); }}
    >
      {KATA_VISIT_CHOICES.map((opt) => <option key={opt.visits} value={opt.visits}>{opt.label}</option>)}
    </select>
  ) : null;

  const batchSelect = desktop ? (
    <select
      aria-label="KataGo 批大小"
      title={`推理批大小 ${settings.batchSize ?? 64}`}
      value={String(settings.batchSize ?? 64)}
      disabled={busy}
      onChange={(event) => { void change({ ...settings, batchSize: Number(event.target.value) }); }}
    >
      {KATA_BATCH_CHOICES.map((b) => <option key={b} value={b}>{String(b)}</option>)}
    </select>
  ) : null;

  if (variant === "panel") {
    if (!desktop) {
      return (
        <div className="kata-tuning">
          <label className="kata-tuning-cell"><span>模型</span>{profileSelect}</label>
          <label className="kata-tuning-cell"><span>线程</span>{threadSelect}</label>
          <label className="kata-tuning-cell"><span>缓存</span>{cacheSelect}</label>
          <button type="button" className="kata-tuning-reset" disabled={busy} onClick={() => { void reset(); }}>恢复默认</button>
        </div>
      );
    }
    const pondering = settings.pondering ?? true;
    const backendLabel = probe?.activeBackend === "opencl" ? "GPU OpenCL" : probe?.activeBackend === "cpu" ? "CPU" : "探测中";
    const modelLabel = probe?.activeModelName || KATA_PROFILE_NET[profile] || "自定义权重";
    const hardwareNote = `${backendLabel} · ${modelLabel}${probe?.gpuName ? ` · ${probe.gpuName}` : ""}${
      probe?.activeBackend === "opencl" ? (probe.openclTuned ? " · 已调优" : " · 首次启动自动调优") : ""
    }`;
    return (
      <div className="kata-tuning kata-tuning--desk">
        <div className="kata-desk-head">
          <div className="kata-desk-title">
            <span className="kata-desk-badge" aria-hidden="true"><Sparkles size={13} /></span>
            <div>
              <b>KataGo 引擎设置</b>
              <small title={hardwareNote}>{hardwareNote}</small>
            </div>
          </div>
        </div>
        <div className="kata-desk-grid">
          <label className="kata-desk-field"><span>模型</span>{profileSelect}</label>
          <label className="kata-desk-field"><span>算力</span>{visitsSelect}</label>
          <label className="kata-desk-field"><span>搜索线程</span>{threadSelect}</label>
          <label className="kata-desk-field"><span>评估缓存</span>{cacheSelect}</label>
          <label className="kata-desk-field"><span>计算后端</span>{backendSelect}</label>
          <label className="kata-desk-field"><span>推理批大小</span>{batchSelect}</label>
        </div>
        <div className="kata-desk-actions">
          <button
            type="button"
            role="switch"
            aria-checked={pondering}
            className={`kata-desk-switch${pondering ? " on" : ""}`}
            disabled={busy}
            onClick={() => { void change({ ...settings, pondering: !pondering }); }}
            title="人类思考时引擎后台持续搜索"
          >
            <i aria-hidden="true" />
            <span>后台思考</span>
            <b>{pondering ? "开" : "关"}</b>
          </button>
          <button type="button" className="kata-desk-btn" disabled={busy} onClick={() => { void importCustomModel(); }}>
            <Upload size={12} aria-hidden="true" />导入本地权重
          </button>
          <button type="button" className="kata-desk-btn" disabled={busy} onClick={() => { void reset(); }}>
            <RotateCcw size={12} aria-hidden="true" />恢复默认
          </button>
        </div>
      </div>
    );
  }

  const netLabel = desktop
    ? `${probe?.activeBackend === "opencl" ? "GPU OpenCL" : probe?.activeBackend === "cpu" ? "CPU" : "待机"} · ${probe?.activeModelName || KATA_PROFILE_NET[profile] || "自定义模型"}`
    : (KATA_PROFILE_NET[profile] || "未知档位");

  return (
    <div className="tuned-engine-block kata-tuning-rows">
      <div className="tuned-engine-head">
        <span className="tuned-engine-label">KataGo</span>
        <output className="tuned-engine-value">{netLabel}</output>
        {desktop && <button type="button" className="tuned-mini-toggle" disabled={busy} onClick={() => { void importCustomModel(); }}>导入权重</button>}
        <button type="button" className="tuned-mini-toggle" disabled={busy} onClick={() => { void reset(); }}>恢复默认</button>
      </div>
      {desktop && <label className="tuned-engine-threads"><span>计算后端</span>{backendSelect}</label>}
      <label className="tuned-engine-threads"><span>模型档位</span>{profileSelect}</label>
      {desktop && <label className="tuned-engine-threads"><span>计算预算</span>{visitsSelect}</label>}
      <label className="tuned-engine-threads"><span>搜索线程</span>{threadSelect}</label>
      {desktop && <label className="tuned-engine-threads"><span>推理批大小</span>{batchSelect}</label>}
      <label className="tuned-engine-threads"><span>评估缓存</span>{cacheSelect}</label>
      {desktop && (
        <label className="tuned-engine-threads">
          <span>后台思考</span>
          <input
            type="checkbox"
            checked={settings.pondering ?? true}
            disabled={busy}
            onChange={(event) => { void change({ ...settings, pondering: event.target.checked }); }}
          />
        </label>
      )}
    </div>
  );
}
