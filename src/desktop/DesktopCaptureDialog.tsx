import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  Camera,
  ClipboardPaste,
  Eye,
  Monitor,
  Pin,
  PinOff,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import { recognizeBoardImage, type BoardRoi, type ImageRecognitionResult } from "../image-recognition";
import type { Puzzle, PuzzleCollection, PuzzleStone } from "../puzzles";
import type { Cell, Player, RuleSet } from "../types";
import {
  captureScreenImage,
  captureWindowImage,
  dataUrlToImageFile,
  listCaptureWindows,
  setDesktopWindowTopmost,
  type CaptureWindowInfo,
} from "./desktop-capture-bridge";

export interface DesktopCaptureDialogProps {
  open: boolean;
  onClose: () => void;
  collections: PuzzleCollection[];
  initialFile?: File | null;
  onSavePuzzle: (payload: {
    collectionId: string;
    newCollectionTitle?: string;
    puzzle: Puzzle;
    openImmediately: boolean;
  }) => void;
  onImportToRecord: (result: ImageRecognitionResult, board: Cell[][], name: string) => void;
  onToast?: (message: string) => void;
}

const emptyBoard = (size: number): Cell[][] =>
  Array.from({ length: size }, () => Array.from({ length: size }, () => null));

/**
 * Unified desktop split-pane Multi-Window Visual Capture & Rapid Endgame Puzzle Entry dialog.
 * Replaces the phone-only two-step BoardAlignScreen -> ImageVerifyScreen flow on desktop.
 */
export function DesktopCaptureDialog({
  open,
  onClose,
  collections,
  initialFile = null,
  onSavePuzzle,
  onImportToRecord,
  onToast,
}: DesktopCaptureDialogProps) {
  const [windows, setWindows] = useState<CaptureWindowInfo[]>([]);
  const [selectedHwnd, setSelectedHwnd] = useState<number>(0);
  const [topmost, setTopmost] = useState(false);
  const [imageUrl, setImageUrl] = useState<string>("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [imageName, setImageName] = useState<string>("截图残局");
  const [recognizing, setRecognizing] = useState(false);
  const [recognition, setRecognition] = useState<ImageRecognitionResult | null>(null);
  const [board, setBoard] = useState<Cell[][]>(() => emptyBoard(15));
  const [boardSize, setBoardSize] = useState(15);
  const [viewMode, setViewMode] = useState<"overlay" | "photo" | "result">("overlay");
  const [editTool, setEditTool] = useState<"black" | "white" | "erase">("black");
  const [roiMode, setRoiMode] = useState(false);
  const [roi, setRoi] = useState<BoardRoi | null>(null);
  const [errorMsg, setErrorMsg] = useState("");
  const [imageBox, setImageBox] = useState({ width: 0, height: 0 });

  // Endgame puzzle metadata
  const [target, setTarget] = useState<"puzzle" | "record">("puzzle");
  const [collectionId, setCollectionId] = useState<string>("__capture_default__");
  const [title, setTitle] = useState<string>("");
  const [firstPlayer, setFirstPlayer] = useState<Player>("black");
  const [rule, setRule] = useState<RuleSet>("renju");
  const [difficulty, setDifficulty] = useState<1 | 2 | 3 | 4 | 5>(3);
  const [prompt, setPrompt] = useState<string>("");

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const roiDragRef = useRef<{ startX: number; startY: number } | null>(null);
  const prevUrlRef = useRef<string>("");

  const refreshWindows = useCallback(async () => {
    const list = await listCaptureWindows();
    setWindows(list);
    if (list.length > 0 && !list.some((w) => w.hwnd === selectedHwnd)) {
      setSelectedHwnd(list[0].hwnd);
    }
  }, [selectedHwnd]);

  const runRecognition = useCallback(async (file: File, nextRoi: BoardRoi | null) => {
    setRecognizing(true);
    setErrorMsg("");
    try {
      const res = await recognizeBoardImage(file, 15, { roi: nextRoi ?? undefined });
      setRecognition(res);
      setBoardSize(res.boardSize || 15);
      setBoard(res.board.map((row) => [...row]));
      const blacks = res.board.flat().filter((c) => c === "black").length;
      const whites = res.board.flat().filter((c) => c === "white").length;
      setFirstPlayer(blacks > whites ? "white" : "black");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "识盘失败，请调整区域或更换截图。");
    } finally {
      setRecognizing(false);
    }
  }, []);

  const loadFile = useCallback((file: File, label?: string) => {
    if (prevUrlRef.current.startsWith("blob:")) URL.revokeObjectURL(prevUrlRef.current);
    const url = URL.createObjectURL(file);
    prevUrlRef.current = url;
    setImageUrl(url);
    setImageFile(file);
    setImageName(label || file.name.replace(/\.[^.]+$/, "") || "截图残局");
    setRoi(null);
    setRoiMode(false);
    void runRecognition(file, null);
  }, [runRecognition]);

  useEffect(() => {
    if (!open) return;
    void refreshWindows();
    if (collections.length > 0 && collectionId === "__capture_default__") {
      const existing = collections.find((c) => c.id === "desktop-captured-puzzles");
      if (existing) setCollectionId(existing.id);
    }
  }, [open, refreshWindows, collections, collectionId]);

  useEffect(() => {
    if (open && initialFile) {
      loadFile(initialFile);
    }
  }, [open, initialFile, loadFile]);

  useEffect(() => {
    if (!open) return;
    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            event.preventDefault();
            loadFile(blob, `剪贴板_${new Date().toLocaleTimeString("zh-CN", { hour12: false }).replace(/:/g, "")}`);
          }
          break;
        }
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, loadFile, onClose]);

  useEffect(() => () => {
    if (prevUrlRef.current.startsWith("blob:")) URL.revokeObjectURL(prevUrlRef.current);
  }, []);

  const stoneCounts = useMemo(() => {
    let black = 0;
    let white = 0;
    for (const row of board) {
      for (const cell of row) {
        if (cell === "black") black += 1;
        else if (cell === "white") white += 1;
      }
    }
    return { black, white, total: black + white };
  }, [board]);

  const measureImg = () => {
    const rect = imgRef.current?.getBoundingClientRect();
    if (rect) setImageBox({ width: rect.width, height: rect.height });
  };
  const handleCaptureSelectedWindow = async () => {
    if (!selectedHwnd) return;
    setErrorMsg("");
    try {
      const targetWin = windows.find((w) => w.hwnd === selectedHwnd);
      const res = await captureWindowImage(selectedHwnd);
      const file = await dataUrlToImageFile(res.dataUrl, `${targetWin?.title || "window"}.bmp`);
      loadFile(file, targetWin?.title?.slice(0, 24) || "窗口抓图");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "窗口截图失败");
    }
  };

  const handleCaptureScreen = async () => {
    setErrorMsg("");
    try {
      const res = await captureScreenImage();
      const file = await dataUrlToImageFile(res.dataUrl, "screen.bmp");
      loadFile(file, "屏幕抓图");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "屏幕截图失败");
    }
  };

  const handleToggleTopmost = async () => {
    const next = !topmost;
    const ok = await setDesktopWindowTopmost(next);
    if (ok) {
      setTopmost(next);
      onToast?.(next ? "窗口已置顶，方便边看边录残局题" : "已取消窗口置顶");
    }
  };

  const shiftBoard = (dr: number, dc: number) => {
    for (let r = 0; r < boardSize; r += 1) {
      for (let c = 0; c < boardSize; c += 1) {
        if (board[r]?.[c] && (r + dr < 0 || c + dc < 0 || r + dr >= boardSize || c + dc >= boardSize)) {
          setErrorMsg("再往这个方向平移会把棋子移出棋盘");
          return;
        }
      }
    }
    setErrorMsg("");
    setBoard((curr) => {
      const next = emptyBoard(boardSize);
      for (let r = 0; r < boardSize; r += 1) {
        for (let c = 0; c < boardSize; c += 1) {
          if (curr[r]?.[c]) next[r + dr][c + dc] = curr[r][c];
        }
      }
      return next;
    });
  };

  const handleOverlayPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (roiMode) {
      const x = (event.clientX - rect.left) / rect.width;
      const y = (event.clientY - rect.top) / rect.height;
      roiDragRef.current = { startX: x, startY: y };
      setRoi({ x, y, w: 0.01, h: 0.01 });
      return;
    }
    const grid = recognition?.grid;
    const canvas = recognition?.gridCanvas;
    if (!grid || !canvas?.width || !canvas?.height) return;
    const cx = ((event.clientX - rect.left) / rect.width) * canvas.width;
    const cy = ((event.clientY - rect.top) / rect.height) * canvas.height;
    const col = Math.round((cx - grid.originX) / grid.spacingX);
    const row = Math.round((cy - grid.originY) / grid.spacingY);
    if (row < 0 || col < 0 || row >= boardSize || col >= boardSize) return;
    setBoard((curr) => {
      const next = curr.map((line) => [...line]);
      next[row][col] = editTool === "erase" ? null : editTool;
      return next;
    });
  };

  const handleOverlayPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!roiMode || !roiDragRef.current) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const cx = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    const cy = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height));
    const sx = roiDragRef.current.startX;
    const sy = roiDragRef.current.startY;
    setRoi({
      x: Math.min(sx, cx),
      y: Math.min(sy, cy),
      w: Math.max(0.02, Math.abs(cx - sx)),
      h: Math.max(0.02, Math.abs(cy - sy)),
    });
  };

  const handleOverlayPointerUp = () => {
    if (!roiMode || !roiDragRef.current) return;
    roiDragRef.current = null;
    if (imageFile && roi && roi.w > 0.05 && roi.h > 0.05) {
      setRoiMode(false);
      void runRecognition(imageFile, roi);
    }
  };

  const submitSave = (openImmediately: boolean) => {
    if (stoneCounts.total === 0) {
      setErrorMsg("当前未识别到任何棋子，请重新抓图、框选棋盘或手工点格补子。");
      return;
    }
    if (target === "record" && recognition) {
      onImportToRecord(recognition, board, title.trim() || imageName);
      onClose();
      return;
    }
    const stones: PuzzleStone[] = [];
    for (let r = 0; r < boardSize; r += 1) {
      for (let c = 0; c < boardSize; c += 1) {
        const cell = board[r]?.[c];
        if (cell) stones.push({ row: r, col: c, player: cell });
      }
    }
    const puzzle: Puzzle = {
      id: `cap-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: title.trim() || `${imageName} (${stoneCounts.total}子)`,
      prompt: prompt.trim() || `${firstPlayer === "black" ? "黑" : "白"}先，找出最佳应对`,
      difficulty,
      stones,
      player: firstPlayer,
      boardSize,
      rule,
    };
    onSavePuzzle({
      collectionId: collectionId === "__capture_default__" ? "desktop-captured-puzzles" : collectionId,
      newCollectionTitle: collectionId === "__capture_default__" ? "多窗口快录残局集" : undefined,
      puzzle,
      openImmediately,
    });
    if (openImmediately) {
      onClose();
    } else {
      setTitle("");
      setPrompt("");
      onToast?.(`已录入残局题「${puzzle.title}」，可继续抓取下一题`);
    }
  };

  if (!open) return null;

  const grid = recognition?.grid;
  const gridCanvas = recognition?.gridCanvas;
  const toDisp = (cx: number, cy: number) => {
    if (!gridCanvas?.width || !gridCanvas?.height) return { x: 0, y: 0 };
    return {
      x: (cx / gridCanvas.width) * imageBox.width,
      y: (cy / gridCanvas.height) * imageBox.height,
    };
  };
  const stepX = grid && gridCanvas?.width ? (grid.spacingX / gridCanvas.width) * imageBox.width : 0;
  const stoneR = stepX > 0 ? Math.max(4, stepX * 0.44) : 6;

  return (
    <div
      className="desk-cap-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="desk-cap-dialog" role="dialog" aria-modal="true" aria-label="多窗口抓图快速录入残局题">
        <header className="desk-cap-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Camera size={16} aria-hidden="true" />
            <b>多窗口抓图 · 快速录入残局题</b>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button type="button" className="desk-chip-btn" onClick={() => { void handleToggleTopmost(); }}>
              {topmost ? <PinOff size={13} aria-hidden="true" /> : <Pin size={13} aria-hidden="true" />}
              <span>{topmost ? "取消置顶" : "窗口置顶"}</span>
            </button>
            <button type="button" className="desktop-bar-btn" onClick={onClose} aria-label="关闭抓图录题">
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div className="desk-cap-toolbar">
          <select
            aria-label="选择目标窗口"
            value={String(selectedHwnd)}
            onChange={(e) => setSelectedHwnd(Number(e.target.value))}
          >
            {windows.length === 0 ? (
              <option value="0">未检测到其他可见窗口</option>
            ) : (
              windows.map((w) => (
                <option key={w.hwnd} value={w.hwnd}>
                  {w.title} ({w.width}×{w.height}){w.minimized ? " [最小化]" : ""}
                </option>
              ))
            )}
          </select>
          <button type="button" className="desk-chip-btn" onClick={() => { void refreshWindows(); }} title="刷新窗口列表">
            <RefreshCw size={12} aria-hidden="true" />
          </button>
          <button type="button" className="desk-chip-btn" disabled={!selectedHwnd} onClick={() => { void handleCaptureSelectedWindow(); }}>
            <Camera size={12} aria-hidden="true" />抓取窗口
          </button>
          <button type="button" className="desk-chip-btn" onClick={() => { void handleCaptureScreen(); }}>
            <Monitor size={12} aria-hidden="true" />全屏抓图
          </button>
          <button type="button" className="desk-chip-btn" onClick={() => fileInputRef.current?.click()}>
            <Upload size={12} aria-hidden="true" />选择图片
          </button>
          <input
            ref={fileInputRef}
            type="file"
            hidden
            accept="image/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) loadFile(f);
              e.target.value = "";
            }}
          />
          {imageFile && (
            <button
              type="button"
              className="desk-chip-btn"
              onClick={() => setRoiMode((on) => !on)}
              title="在图片上拖拽框选棋盘区域后重新识别"
            >
              <Eye size={12} aria-hidden="true" />{roiMode ? "拖拽框选棋盘中…" : "框选重识别"}
            </button>
          )}
        </div>

        <div className="desk-cap-body">
          <div className="desk-cap-stage">
            {!imageUrl ? (
              <div className="desk-cap-empty">
                <ClipboardPaste size={28} aria-hidden="true" />
                <p>从上方选择任意外部五子棋/直播/PDF 窗口抓取，或直接按 <b>Ctrl+V</b> 粘贴截图、选择本地图片。</p>
                <small>抓取后自动识别棋子与网格，可一键录入残局题库。</small>
              </div>
            ) : (
              <div className="desk-cap-canvas-wrap">
                <img
                  ref={imgRef}
                  src={imageUrl}
                  alt={imageName}
                  draggable={false}
                  style={{ opacity: viewMode === "result" ? 0.12 : 1 }}
                  onLoad={measureImg}
                />
                {imageBox.width > 0 && (
                  <svg
                    className="desk-cap-overlay"
                    viewBox={`0 0 ${Math.max(1, imageBox.width)} ${Math.max(1, imageBox.height)}`}
                    onPointerDown={handleOverlayPointerDown}
                    onPointerMove={handleOverlayPointerMove}
                    onPointerUp={handleOverlayPointerUp}
                  >
                    {roi && roiMode && (
                      <rect
                        x={roi.x * imageBox.width}
                        y={roi.y * imageBox.height}
                        width={roi.w * imageBox.width}
                        height={roi.h * imageBox.height}
                        fill="rgba(54, 94, 75, 0.18)"
                        stroke="#365e4b"
                        strokeWidth={2}
                        strokeDasharray="6 4"
                      />
                    )}
                    {grid && viewMode !== "photo" && Array.from({ length: boardSize }, (_, i) => {
                      const vt = toDisp(grid.originX + i * grid.spacingX, grid.originY);
                      const vb = toDisp(grid.originX + i * grid.spacingX, grid.originY + (boardSize - 1) * grid.spacingY);
                      const hl = toDisp(grid.originX, grid.originY + i * grid.spacingY);
                      const hr = toDisp(grid.originX + (boardSize - 1) * grid.spacingX, grid.originY + i * grid.spacingY);
                      return (
                        <g key={`gl-${i}`} stroke="rgba(54,94,75,0.5)" strokeWidth={i === 0 || i === boardSize - 1 ? 1.5 : 0.8}>
                          <line x1={vt.x} y1={vt.y} x2={vb.x} y2={vb.y} />
                          <line x1={hl.x} y1={hl.y} x2={hr.x} y2={hr.y} />
                        </g>
                      );
                    })}
                    {grid && viewMode !== "photo" && board.flatMap((row, r) => row.map((cell, c) => {
                      if (!cell) return null;
                      const pt = toDisp(grid.originX + c * grid.spacingX, grid.originY + r * grid.spacingY);
                      return (
                        <circle
                          key={`st-${r}-${c}`}
                          cx={pt.x}
                          cy={pt.y}
                          r={stoneR}
                          fill={cell === "black" ? "rgba(25,25,22,0.88)" : "rgba(248,245,238,0.92)"}
                          stroke={cell === "black" ? "#fff" : "#292620"}
                          strokeWidth={1.2}
                        />
                      );
                    }))}
                  </svg>
                )}
              </div>
            )}
          </div>

          <aside className="desk-cap-side">
            <div className="desk-engine-seg" role="radiogroup" aria-label="导入去向">
              <button type="button" className={target === "puzzle" ? "is-selected" : ""} onClick={() => setTarget("puzzle")} style={{ gridColumn: "span 1" }}>
                残局题库
              </button>
              <button type="button" className={target === "record" ? "is-selected" : ""} onClick={() => setTarget("record")} style={{ gridColumn: "span 2" }}>
                导入打谱研究
              </button>
            </div>

            <div style={{ fontSize: 12, color: "var(--muted)" }}>
              {recognizing
                ? "正在识别棋盘与棋子…"
                : recognition
                  ? `识别完成：黑 ${stoneCounts.black} / 白 ${stoneCounts.white} · 置信度 ${Math.round(recognition.confidence * 100)}%`
                  : "等待截取或粘贴棋盘图片"}
            </div>

            {errorMsg && <div className="desk-engine-pop-alert">{errorMsg}</div>}

            {imageUrl && (
              <>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button type="button" className="desk-chip-btn" onClick={() => setViewMode("overlay")} disabled={viewMode === "overlay"}>叠图</button>
                  <button type="button" className="desk-chip-btn" onClick={() => setViewMode("photo")} disabled={viewMode === "photo"}>原图</button>
                  <button type="button" className="desk-chip-btn" onClick={() => setViewMode("result")} disabled={viewMode === "result"}>结果</button>
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                  <span style={{ fontSize: 11.5, color: "var(--muted)" }}>点格校正:</span>
                  <button type="button" className="desk-chip-btn" style={{ borderColor: editTool === "black" ? "var(--green)" : undefined }} onClick={() => setEditTool("black")}>补黑</button>
                  <button type="button" className="desk-chip-btn" style={{ borderColor: editTool === "white" ? "var(--green)" : undefined }} onClick={() => setEditTool("white")}>补白</button>
                  <button type="button" className="desk-chip-btn" style={{ borderColor: editTool === "erase" ? "var(--green)" : undefined }} onClick={() => setEditTool("erase")}>去子</button>
                </div>
                <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                  <span style={{ fontSize: 11.5, color: "var(--muted)", marginRight: 4 }}>整盘平移:</span>
                  <button type="button" className="desk-chip-btn" onClick={() => shiftBoard(-1, 0)}>↑</button>
                  <button type="button" className="desk-chip-btn" onClick={() => shiftBoard(1, 0)}>↓</button>
                  <button type="button" className="desk-chip-btn" onClick={() => shiftBoard(0, -1)}>←</button>
                  <button type="button" className="desk-chip-btn" onClick={() => shiftBoard(0, 1)}>→</button>
                </div>
              </>
            )}

            <label className="desk-cap-field">
              <span>{target === "puzzle" ? "题目标题" : "棋谱标题"}</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={imageName || "例如：黑先必胜残局"} />
            </label>

            {target === "puzzle" && (
              <>
                <label className="desk-cap-field">
                  <span>所属题集</span>
                  <select value={collectionId} onChange={(e) => setCollectionId(e.target.value)}>
                    <option value="__capture_default__">多窗口快录残局集（默认）</option>
                    {collections.map((c) => (
                      <option key={c.id} value={c.id}>{c.title} ({c.puzzles.length} 题)</option>
                    ))}
                  </select>
                </label>

                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  <label className="desk-cap-field">
                    <span>先手方</span>
                    <select value={firstPlayer} onChange={(e) => setFirstPlayer(e.target.value as Player)}>
                      <option value="black">黑先</option>
                      <option value="white">白先</option>
                    </select>
                  </label>
                  <label className="desk-cap-field">
                    <span>难度</span>
                    <select value={String(difficulty)} onChange={(e) => setDifficulty(Number(e.target.value) as 1 | 2 | 3 | 4 | 5)}>
                      <option value="1">1 星入门</option>
                      <option value="2">2 星进阶</option>
                      <option value="3">3 星实战</option>
                      <option value="4">4 星困难</option>
                      <option value="5">5 星大师</option>
                    </select>
                  </label>
                </div>

                <label className="desk-cap-field">
                  <span>规则</span>
                  <select value={rule} onChange={(e) => setRule(e.target.value as RuleSet)}>
                    <option value="renju">连珠（黑方有禁手）</option>
                    <option value="standard">标准五子（无禁·恰五）</option>
                    <option value="freestyle">自由五子（无禁·长连胜）</option>
                  </select>
                </label>

                <label className="desk-cap-field">
                  <span>提示说明（可选）</span>
                  <textarea rows={2} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="如：黑先连续冲四绝杀" />
                </label>
              </>
            )}

            <div className="desk-cap-actions">
              {target === "puzzle" ? (
                <>
                  <button
                    type="button"
                    className="desk-btn-primary"
                    disabled={recognizing || stoneCounts.total === 0}
                    onClick={() => submitSave(true)}
                  >
                    保存并立即练题
                  </button>
                  <button
                    type="button"
                    className="desk-btn-secondary"
                    disabled={recognizing || stoneCounts.total === 0}
                    onClick={() => submitSave(false)}
                  >
                    保存并继续抓下一题
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="desk-btn-primary"
                  disabled={recognizing || !recognition || stoneCounts.total === 0}
                  onClick={() => submitSave(true)}
                >
                  确认导入研究盘
                </button>
              )}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
