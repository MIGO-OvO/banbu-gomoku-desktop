import { useEffect, useState } from "react";
import { Download, RefreshCw, X } from "lucide-react";
import { APP_VERSION } from "../../diagnostics";
import { isTauri } from "../../platform/runtime";
import { checkDesktopUpdate, type DesktopUpdateCheckResult } from "../../platform/desktop-updater";

export function DesktopUpdaterBanner() {
  const [updateInfo, setUpdateInfo] = useState<DesktopUpdateCheckResult | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [percent, setPercent] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void checkDesktopUpdate(APP_VERSION)
        .then((res) => {
          if (active && res.available) setUpdateInfo(res);
        })
        .catch(() => undefined);
    }, 3500);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, []);

  if (!isTauri() || !updateInfo?.available || dismissed) return null;

  const handleInstall = async () => {
    if (!updateInfo.install || installing) return;
    setInstalling(true);
    setError("");
    setPercent(0);
    try {
      await updateInfo.install((progress) => setPercent(progress.percent));
    } catch (err) {
      setInstalling(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="desktop-updater-banner" role="status" aria-live="polite">
      <div className="desktop-updater-copy">
        <RefreshCw size={15} className={installing ? "spin" : undefined} />
        <span>
          发现桌面新版本 <strong>v{updateInfo.version}</strong>（当前 v{APP_VERSION}）
          {error ? ` · 更新失败：${error}` : ""}
        </span>
      </div>
      <div className="desktop-updater-actions">
        <button
          type="button"
          className="desktop-updater-btn"
          disabled={installing}
          onClick={() => { void handleInstall(); }}
        >
          <Download size={14} />
          <span>{installing ? `正在热更新 ${percent}%…` : "一键更新并重启"}</span>
        </button>
        {!installing && (
          <button
            type="button"
            className="desktop-updater-close"
            aria-label="忽略本次更新提示"
            onClick={() => setDismissed(true)}
          >
            <X size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
