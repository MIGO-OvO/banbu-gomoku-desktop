import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { RotateCw, X } from "lucide-react";
import type { AnnotationHighlight } from "../../annotation-highlight";
import { annotationHighlightColor } from "../../annotation-highlight";
import { styleForMark } from "../../annotation-presets";
import type { BoardTheme, StoneTheme } from "../../app-shell-types";
import { BoardMaterialSurface } from "../../appearance/BoardMaterialSurface";
import { effectAccent, isDarkBoard, type EffectScheme } from "../../appearance/effects";
import { boardLayers, boardLineProps, newMaterialBoard, newMaterialStone, stoneMarkup } from "../../appearance/render";
import { SvgHtml } from "../../appearance/svg-html";
import { inverseTransformBoardPosition, normalizeAngleDelta, pointerAngle, rotationStepForAngleDelta, transformBoardPosition, type BoardRotation } from "../../board-transform";
import { clampBoardScale, shouldZoomOnWheel, WHEEL_ZOOM_STEP, zoomAnchorScroll } from "../../board-zoom";
import type { AnalysisCandidateMetric } from "../../enhancement-settings";
import { boardAt, columnName, coordinateName, depthOf, pathToNode } from "../../game";
import { MarkShape } from "../../mark-shape";
import type { OpeningStage } from "../../opening-rules";
import type { AiAnalysisCandidate } from "../../puzzle-ai";
import { renderableBoardVariationNodes } from "../../record-editing";
import { formatRenLibWebLabel, renLibDisplayMark } from "../../renlib-display";
import { isRenLibWebView } from "../../renlib-web/renlib-web-view-session";
import type { BoardMark, GameDocument, Player, Position, RecordNode } from "../../types";
import { BoardAnalysisSurface } from "../ai/AnalysisWidgets";
import { BOARD_VIEWBOX, clampBoardMargin, coordinateLayout, DEFAULT_BOARD_MARGIN } from "../settings/board-margin";
import { DEFAULT_COORDINATE_FONT_SIZE } from "../settings/display-defaults";
import { DEFAULT_MOVE_NUMBER_SCALE } from "../settings/move-number-size";
import { DEFAULT_STONE_SCALE, stoneHitRadiusFor, stoneRadiusFor } from "../settings/stone-size";
import { evaluationLabel, shouldOpenRadialMenu } from "../workspace/radial-menu";

export type BoardMotionKind = "place" | "navigate" | "branch" | null;
export type BoardFeedbackKind = "illegal" | "forbidden";
export type BoardResultKind = "won" | "lost" | "draw" | "complete";
export interface BoardMotionState { kind: BoardMotionKind; version: number; at: string | null }
export interface BoardFeedbackState { position: Position; kind: BoardFeedbackKind; version: number }
export interface BoardResultState { kind: BoardResultKind; label: string }

const symmetryPoint = (point: Position, transform: number, size: number): Position => {
  let x = point.col, y = point.row;
  if (transform >= 4) y = size - 1 - y;
  const turns = transform >= 4 ? transform - 4 : transform;
  for (let turn = 0; turn < turns; turn += 1) [x, y] = [size - 1 - y, x];
  return { row: y, col: x };
};

const symmetricMarksForDisplay = (marks: BoardMark[], board: ReturnType<typeof boardAt>, size: number) => {
  const displayed = new Map<string, BoardMark>();
  for (const mark of marks) displayed.set(`${mark.row},${mark.col}`, mark);
  for (const mark of marks) {
    if (!mark.nativeSymmetry) continue;
    for (let transform = 1; transform < 8; transform += 1) {
      const point = symmetryPoint(mark, transform, size);
      const key = `${point.row},${point.col}`;
      if (!board[point.row]?.[point.col] && !displayed.has(key)) displayed.set(key, { ...mark, ...point });
    }
  }
  for (const mark of marks) if (!mark.nativeSymmetry) displayed.set(`${mark.row},${mark.col}`, mark);
  return [...displayed.values()];
};

const hasNativeAnnotation = (node: Pick<RecordNode, "comment" | "renLibAnnotations">) =>
  Boolean(node.comment || node.renLibAnnotations?.some((annotation) => annotation.text));

export interface BoardProps {
  document: GameDocument; currentId: string; showNumbers: boolean; showCoordinates: boolean;
  showLastMove?: boolean; moveNumberScale?: number; gridLineWidth?: number; coordinateFontSize?: number;
  largeBoard: boolean; boardMargin?: number; stoneSize?: number; currentBookmarked?: boolean;
  rotation: BoardRotation; mirrored: boolean; initialDepth?: number; disabled?: boolean;
  previewPlayer?: Player;
  hideVariations?: boolean;
  confirmPlacement?: boolean; boardTheme?: BoardTheme; stoneTheme?: StoneTheme;
  boardOpacity?: number; stoneOpacity?: number; annotationHighlight?: AnnotationHighlight;
  forbiddenMarkers?: Array<Position & { reason: string }>; winningLines?: Position[][];
  openingCandidates?: Position[]; analysisCandidates?: AiAnalysisCandidate[];
  analysisContextKey?: string; analysisCandidateMetric?: AnalysisCandidateMetric;
  analysisPreviewLine?: Array<Position & { player: Player }>;
  analysisPreviewSelection?: { contextKey: string; row: number; col: number } | null;
  analysisCandidateDecimals?: number; analysisCandidateCount?: number; analysisShowCandidates?: boolean; analysisPreviewGuide?: boolean;
  openingStage?: OpeningStage; thinking?: boolean; thinkingIndicatorPosition?: "corner" | "below";
  onStopThinking?: () => void; gestureZoomEnabled?: boolean; gestureSwipeEnabled?: boolean;
  gestureRotateEnabled?: boolean; onRotateStep?: (step: 0 | 90 | 270) => void;
  radialMenuEnabled?: boolean; onStepBack?: () => boolean;
  onRadialMenu?: (position: Position, clientX: number, clientY: number) => void;
  motion?: BoardMotionState; placeEffect?: EffectScheme | null; dropEffect?: EffectScheme | null;
  feedback?: BoardFeedbackState | null; result?: BoardResultState | null;
  onPlay: (position: Position) => void; onVariation?: (nodeId: string) => void;
  onMark: (position: Position) => void; onGestureStep?: (direction: -1 | 1) => void;
  onReview?: () => void;
}

export const Board = memo(function Board({
  document, currentId, currentBookmarked = false, showNumbers, showCoordinates, showLastMove = true,
  moveNumberScale = DEFAULT_MOVE_NUMBER_SCALE, gridLineWidth = 1.25, coordinateFontSize = DEFAULT_COORDINATE_FONT_SIZE,
  boardMargin = DEFAULT_BOARD_MARGIN, stoneSize = DEFAULT_STONE_SCALE, largeBoard, rotation, mirrored,
  initialDepth = 0, disabled = false, previewPlayer, hideVariations, confirmPlacement = false, forbiddenMarkers = [], winningLines = [],
  openingCandidates = [], analysisCandidates = [], analysisContextKey = "", analysisCandidateMetric = "winRate",
  analysisCandidateDecimals = 0, analysisCandidateCount = 5, analysisShowCandidates = false, analysisPreviewLine = [],
  analysisPreviewSelection = null, analysisPreviewGuide = false, openingStage, thinking = false,
  thinkingIndicatorPosition = "corner", onStopThinking, motion, placeEffect, dropEffect, feedback, result,
  boardTheme = "wood", stoneTheme = "classic", boardOpacity = 1, stoneOpacity = 1, annotationHighlight = "none",
  gestureZoomEnabled = false, gestureSwipeEnabled = false, gestureRotateEnabled = false, onRotateStep,
  radialMenuEnabled = false, onRadialMenu, onStepBack, onPlay, onVariation, onMark, onGestureStep, onReview,
}: BoardProps) {
  const safeCurrentId = document.nodes[currentId] ? currentId : document.rootId;
  const [resultDismissed, setResultDismissed] = useState(false);
  useEffect(() => { setResultDismissed(false); }, [result?.kind, result?.label]);
  const board = useMemo(() => boardAt(document, safeCurrentId), [document, safeCurrentId]);
  const [pendingPoint, setPendingPoint] = useState<Position | null>(null);
  useEffect(() => { setPendingPoint(null); }, [safeCurrentId, document]);
  const pendingLive = pendingPoint !== null && !board[pendingPoint.row]?.[pendingPoint.col];
  const path = useMemo(() => pathToNode(document, safeCurrentId), [document, safeCurrentId]);
  let turn = 0;
  const numbers = new Map<string, number | undefined>();
  path.forEach((node) => {
    if (node.move || node.passPlayer) turn += 1;
    if (node.move) numbers.set(`${node.move.row},${node.move.col}`, turn > initialDepth ? turn - initialDepth : undefined);
  });
  const current = document.nodes[currentId] || document.nodes[document.rootId] || { id: document.rootId, parentId: null, children: [], move: null, comment: "", marks: [] };
  const boardSize = document.metadata.boardSize || 15;
  const currentPoint = current.move || current.anchor;
  const currentPointKey = currentPoint ? `${currentPoint.row},${currentPoint.col}` : "";
  const winningStoneKeys = useMemo(() => new Set(winningLines.flat().map((point) => `${point.row},${point.col}`)), [winningLines]);
  const forbiddenByPoint = useMemo(() => new Map(forbiddenMarkers.map((point) => [`${point.row},${point.col}`, point.reason])), [forbiddenMarkers]);
  const displayMarks = useMemo(() => symmetricMarksForDisplay(current.marks, board, boardSize), [current.marks, board, boardSize]);
  const displayMarkKeys = useMemo(() => new Set(displayMarks.map((mark) => `${mark.row},${mark.col}`)), [displayMarks]);
  const nativeDisplayMarks = useMemo(() => displayMarks.filter((mark) => mark.renLibNativeLabel), [displayMarks]);
  const userDisplayMarks = useMemo(() => displayMarks.filter((mark) => !mark.renLibNativeLabel), [displayMarks]);
  const markHighlightColor = annotationHighlightColor(annotationHighlight);
  const markHighlightFilter = markHighlightColor ? "url(#annotationHighlightGlow)" : undefined;
  const currentHasVisualMark = Boolean(
    currentPoint && (
      displayMarks.some((mark) => `${mark.row},${mark.col}` === currentPointKey)
      || current.boardText
      || current.renLibMark
    ),
  );
  const occupiedPointKeys = useMemo(() => {
    const out = new Set<string>();
    board.forEach((row, rowIndex) => row.forEach((player, colIndex) => {
      if (player) out.add(`${rowIndex},${colIndex}`);
    }));
    return out;
  }, [board]);
  const variationNodes = useMemo(
    () => hideVariations ? [] : renderableBoardVariationNodes(document, safeCurrentId, occupiedPointKeys, 512),
    [document, occupiedPointKeys, safeCurrentId, hideVariations],
  );
  const variationNodeByPoint = useMemo(() => {
    const out = new Map<string, RecordNode>();
    variationNodes.forEach((node) => {
      const point = node.move || node.anchor;
      if (point) out.set(`${point.row},${point.col}`, node);
    });
    return out;
  }, [variationNodes]);
  const isNativeRenLib = isRenLibWebView(document);
  const longPressTimer = useRef<number | null>(null);
  const lastPointerX = useRef(0);
  const lastPointerY = useRef(0);
  const suppressedClickPoint = useRef<Position | null>(null);
  const touchPoints = useRef(new Map<number, { x: number; y: number }>());
  const gestureStartDistance = useRef<number | null>(null);
  const gestureStartCenter = useRef<{ x: number; y: number } | null>(null);
  const gestureStartScale = useRef(1);
  const gestureStartAngle = useRef<number | null>(null);
  const gestureRotateHandled = useRef(false);
  const gestureSwipeHandled = useRef(false);
  const boardPanRef = useRef({ active: false, lastX: 0, lastY: 0, startX: 0, startY: 0, moved: false });
  const touchBlockUntil = useRef(0);
  const gestureActiveRef = useRef(false);
  const [focusPoint, setFocusPoint] = useState<Position | null>(null);
  const center = Math.floor(boardSize / 2);
  const tabPoint = focusPoint && focusPoint.row < boardSize && focusPoint.col < boardSize
    ? focusPoint : { row: center, col: center };
  const [boardScale, setBoardScale] = useState(1);
  const boardScrollerRef = useRef<HTMLDivElement | null>(null);
  const pendingZoomAnchor = useRef<{ x: number; y: number } | null>(null);
  const previousScaleRef = useRef(1);
  const margin = clampBoardMargin(boardMargin, coordinateFontSize);
  const gap = (BOARD_VIEWBOX - 2 * margin) / Math.max(1, boardSize - 1), end = BOARD_VIEWBOX - margin;
  const coordLayout = coordinateLayout(margin, coordinateFontSize);
  const matBoard = newMaterialBoard(boardTheme);
  const matStone = newMaterialStone(stoneTheme);
  const matLine = matBoard ? boardLineProps(matBoard) : null;
  const separateMaterialSurface = Boolean(matBoard?.motions.length);
  const stoneRadius = stoneRadiusFor(gap, stoneSize);
  const stoneScale = stoneRadius / 15.6;
  const visualPoint = useCallback((point: Position) => transformBoardPosition(point, boardSize, rotation, mirrored), [boardSize, mirrored, rotation]);
  const visualXY = useCallback((point: Position) => {
    const displayed = visualPoint(point);
    return { x: margin + displayed.col * gap, y: margin + displayed.row * gap };
  }, [gap, margin, visualPoint]);
  const boardRef = useRef<SVGSVGElement | null>(null);
  const boardCanvasRef = useRef<HTMLDivElement | null>(null);
  const placedEffectVersion = useRef(motion?.version ?? -1);
  useEffect(() => {
    if (!placeEffect && !dropEffect) return;
    if (motion?.kind !== "place") return;
    if (placedEffectVersion.current === motion.version) return;
    placedEffectVersion.current = motion.version;
    const point = current.move;
    const host = boardRef.current;
    if (!point || !host || motion.at !== current.id) return;
    const payload = { ...visualXY(point), r: stoneRadius, host, accent: effectAccent(isDarkBoard()), gridMin: margin, gridMax: end };
    placeEffect?.spawn?.(placeEffect.id, payload);
    dropEffect?.spawn?.(dropEffect.id, payload);
  }, [motion?.kind, motion?.version, motion?.at, placeEffect, dropEffect, current.move, current.id, visualXY, stoneRadius, margin, end]);
  const starPoints = boardSize === 15 ? [[3, 3], [3, 11], [7, 7], [11, 3], [11, 11]] : boardSize === 19 ? [[3, 3], [3, 15], [9, 9], [15, 3], [15, 15]] : [[Math.floor(boardSize / 2), Math.floor(boardSize / 2)]];
  const clampScale = useCallback((value: number) => clampBoardScale(value), []);
  const [frozenScrollerHeight, setFrozenScrollerHeight] = useState(0);
  const freezeScrollerForZoom = useCallback(() => {
    const scroller = boardScrollerRef.current;
    if (!scroller) return;
    setFrozenScrollerHeight((currentHeight) => currentHeight || scroller.clientHeight);
  }, []);
  const releaseScrollerFreeze = useCallback(() => setFrozenScrollerHeight(0), []);
  const resetScale = useCallback(() => {
    touchPoints.current.clear();
    gestureStartDistance.current = null;
    gestureStartCenter.current = null;
    gestureStartScale.current = 1;
    gestureSwipeHandled.current = false;
    gestureActiveRef.current = false;
    touchBlockUntil.current = 0;
    releaseScrollerFreeze();
    setBoardScale(1);
  }, [releaseScrollerFreeze]);
  const liveScaleRef = useRef<number | null>(null);
  const liveCommitTimer = useRef<number | null>(null);
  const applyLiveScale = useCallback((next: number, anchor: { x: number; y: number }) => {
    const svg = boardCanvasRef.current;
    const scroller = boardScrollerRef.current;
    if (!svg || !scroller) return;
    const ratio = next / previousScaleRef.current;
    const width = svg.clientWidth || 1;
    const height = svg.clientHeight || 1;
    const fracX = Math.min(100, Math.max(0, ((scroller.scrollLeft + anchor.x) / width) * 100));
    const fracY = Math.min(100, Math.max(0, ((scroller.scrollTop + anchor.y) / height) * 100));
    svg.style.transformOrigin = `${fracX.toFixed(3)}% ${fracY.toFixed(3)}%`;
    svg.style.transform = `scale(${ratio.toFixed(4)})`;
    svg.style.willChange = "transform";
    liveScaleRef.current = next;
  }, []);
  const commitLiveScale = useCallback(() => {
    if (liveCommitTimer.current !== null) { window.clearTimeout(liveCommitTimer.current); liveCommitTimer.current = null; }
    const live = liveScaleRef.current;
    if (live === null) return;
    liveScaleRef.current = null;
    const svg = boardCanvasRef.current;
    if (svg) { svg.style.transform = ""; svg.style.transformOrigin = ""; svg.style.willChange = ""; }
    setBoardScale(live);
  }, []);
  const scheduleLiveScaleCommit = useCallback(() => {
    if (liveCommitTimer.current !== null) window.clearTimeout(liveCommitTimer.current);
    liveCommitTimer.current = window.setTimeout(() => { liveCommitTimer.current = null; commitLiveScale(); }, 160);
  }, [commitLiveScale]);
  const endGestureInteraction = useCallback(() => {
    gestureStartDistance.current = null;
    gestureStartCenter.current = null;
    gestureStartScale.current = 1;
    gestureSwipeHandled.current = false;
    commitLiveScale();
    if (gestureActiveRef.current) touchBlockUntil.current = Math.max(touchBlockUntil.current, Date.now() + 260);
    gestureActiveRef.current = false;
  }, [commitLiveScale]);
  useEffect(() => {
    if (!gestureZoomEnabled && !gestureSwipeEnabled) return;
    const release = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      if (!touchPoints.current.delete(event.pointerId)) return;
      boardPanRef.current.active = false;
      if (touchPoints.current.size > 0) return;
      endGestureInteraction();
    };
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    return () => {
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
    };
  }, [endGestureInteraction, gestureSwipeEnabled, gestureZoomEnabled]);
  const applyGestureTouch = useCallback((event: ReactPointerEvent<SVGElement | HTMLDivElement>, kind: "down" | "move" | "up" | "cancel") => {
    if (event.pointerType !== "touch" || (!gestureZoomEnabled && !gestureSwipeEnabled && !gestureRotateEnabled)) return;
    const point = { x: event.clientX, y: event.clientY };
    if (kind === "down") {
      touchPoints.current.set(event.pointerId, point);
      if (touchPoints.current.size > 1) gestureActiveRef.current = true;
      if (boardScale > 1.01) {
        boardPanRef.current = { active: true, lastX: point.x, lastY: point.y, startX: point.x, startY: point.y, moved: false };
      }
    } else if (kind === "move") {
      if (!touchPoints.current.has(event.pointerId)) return;
      if (boardScale > 1.01 && touchPoints.current.size === 1 && boardPanRef.current.active) {
        const scroller = event.currentTarget.parentElement;
        const dx = point.x - boardPanRef.current.lastX;
        const dy = point.y - boardPanRef.current.lastY;
        if (Math.abs(point.x - boardPanRef.current.startX) + Math.abs(point.y - boardPanRef.current.startY) > 8) boardPanRef.current.moved = true;
        if (scroller) { scroller.scrollLeft -= dx; scroller.scrollTop -= dy; }
        if (boardPanRef.current.moved) { gestureActiveRef.current = true; touchBlockUntil.current = Date.now() + 260; }
        boardPanRef.current.lastX = point.x; boardPanRef.current.lastY = point.y;
      }
      touchPoints.current.set(event.pointerId, point);
    } else {
      if (!touchPoints.current.delete(event.pointerId)) return;
      boardPanRef.current.active = false;
      if (touchPoints.current.size === 0) { endGestureInteraction(); return; }
    }
    if (touchPoints.current.size < 2) {
      gestureStartDistance.current = null;
      gestureStartCenter.current = null;
      gestureStartScale.current = 1;
      gestureStartAngle.current = null;
      gestureRotateHandled.current = false;
      gestureSwipeHandled.current = false;
      return;
    }
    const [first, second] = Array.from(touchPoints.current.values());
    const distance = Math.hypot(first.x - second.x, first.y - second.y) || 1;
    const center = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
    if (gestureStartDistance.current === null || kind === "down") {
      gestureStartDistance.current = distance;
      gestureStartCenter.current = center;
      gestureStartScale.current = boardScale;
      gestureStartAngle.current = pointerAngle(first, second);
      gestureRotateHandled.current = false;
      gestureSwipeHandled.current = false;
      return;
    }
    if (gestureZoomEnabled) {
      const nextScale = clampScale(gestureStartScale.current * (distance / gestureStartDistance.current));
      if (Math.abs(nextScale - boardScale) > 0.01) {
        gestureActiveRef.current = true;
        const scroller = boardScrollerRef.current;
        if (scroller) {
          const box = scroller.getBoundingClientRect();
          pendingZoomAnchor.current = { x: center.x - box.left, y: center.y - box.top };
          freezeScrollerForZoom();
          applyLiveScale(nextScale, pendingZoomAnchor.current);
        }
      }
    }
    const startCenter = gestureStartCenter.current || center;
    const deltaX = center.x - startCenter.x;
    const deltaY = center.y - startCenter.y;
    if (gestureRotateEnabled && !gestureRotateHandled.current && gestureStartAngle.current !== null && Math.abs(distance - gestureStartDistance.current) < 26 && Math.abs(deltaX) < 72) {
      const delta = normalizeAngleDelta(pointerAngle(first, second) - gestureStartAngle.current);
      const step = rotationStepForAngleDelta(delta);
      if (step !== 0) {
        gestureRotateHandled.current = true;
        gestureActiveRef.current = true;
        touchBlockUntil.current = Date.now() + 260;
        onRotateStep?.(step);
      }
    }
    if (gestureSwipeEnabled && !gestureSwipeHandled.current && onGestureStep && Math.abs(deltaX) > 72 && Math.abs(deltaX) > Math.abs(deltaY) * 1.35 && Math.abs(distance - gestureStartDistance.current) < 26) {
      gestureSwipeHandled.current = true;
      gestureActiveRef.current = true;
      touchBlockUntil.current = Date.now() + 260;
      onGestureStep(deltaX < 0 ? 1 : -1);
    }
  }, [boardScale, clampScale, endGestureInteraction, freezeScrollerForZoom, gestureSwipeEnabled, gestureZoomEnabled, gestureRotateEnabled, onRotateStep, onGestureStep]);
  const isTouchGestureBlocked = () => touchBlockUntil.current > Date.now() || gestureActiveRef.current;
  useEffect(() => {
    const scroller = boardScrollerRef.current;
    if (!scroller || !gestureZoomEnabled) return;
    const onWheel = (event: WheelEvent) => {
      if (!shouldZoomOnWheel(event)) return;
      event.preventDefault();
      const box = scroller.getBoundingClientRect();
      pendingZoomAnchor.current = { x: event.clientX - box.left, y: event.clientY - box.top };
      freezeScrollerForZoom();
      const factor = event.deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP;
      applyLiveScale(clampBoardScale((liveScaleRef.current ?? previousScaleRef.current) * factor), pendingZoomAnchor.current);
      scheduleLiveScaleCommit();
    };
    scroller.addEventListener("wheel", onWheel, { passive: false });
    return () => scroller.removeEventListener("wheel", onWheel);
  }, [freezeScrollerForZoom, gestureZoomEnabled]);
  useLayoutEffect(() => {
    const scroller = boardScrollerRef.current;
    const anchor = pendingZoomAnchor.current;
    const fromScale = previousScaleRef.current;
    previousScaleRef.current = boardScale;
    if (!scroller || !anchor || fromScale === boardScale) return;
    pendingZoomAnchor.current = null;
    const next = zoomAnchorScroll({
      anchorX: anchor.x, anchorY: anchor.y,
      scrollLeft: scroller.scrollLeft, scrollTop: scroller.scrollTop,
      fromScale, toScale: boardScale,
    });
    scroller.scrollLeft = next.left;
    scroller.scrollTop = next.top;
    if (boardScale <= 1.01) releaseScrollerFreeze();
  }, [boardScale, releaseScrollerFreeze]);
  useEffect(() => {
    resetScale();
  }, [document.id, resetScale]);
  const gestureTouchAction = (!gestureZoomEnabled && !gestureSwipeEnabled && !gestureRotateEnabled) ? undefined : (boardScale > 1.01 ? "none" : "pan-x pan-y");
  const boardZoomed = boardScale > 1.01;
  const boardScrollerStyle = {
    "--board-axis-band-frac": (margin / 572).toFixed(4),
    ...(boardZoomed ? { maxHeight: frozenScrollerHeight ? `${frozenScrollerHeight}px` : "max(260px, calc(100dvh - 300px))" } : {}),
  } as CSSProperties;
  const staticBoardKey = JSON.stringify([
    board, current.move ?? null, [...winningStoneKeys].sort(),
    path.length, initialDepth, document.id, current.id,
    stoneTheme, matStone ?? null, stoneRadius, stoneScale, stoneOpacity,
    showNumbers, showLastMove, currentBookmarked, currentHasVisualMark, hasNativeAnnotation(current),
    annotationHighlight ?? null, feedback ?? null, result?.kind ?? null,
    motion ? `${motion.at ?? ""},${motion.kind ?? ""},${motion.version}` : "",
    placeEffect?.id ?? "", dropEffect?.id ?? "",
    rotation, mirrored, largeBoard, boardSize, margin, gap, gridLineWidth, coordinateFontSize, boardTheme,
  ]);
  const stoneLayer = useMemo(() => (
    board.flatMap((row, rowIndex) => row.map((player, colIndex) => {
      if (!player) return null;
      const { x, y } = visualXY({ row: rowIndex, col: colIndex });
      const number = numbers.get(`${rowIndex},${colIndex}`), isLast = current.move?.row === rowIndex && current.move?.col === colIndex;
      const isWinningStone = winningStoneKeys.has(`${rowIndex},${colIndex}`);
      const jewelMaterial = stoneTheme === "gold-diamond" ? (player === "black" ? "diamond" : "gold") : stoneTheme;
      const stoneGradient = jewelMaterial === "classic" ? (player === "black" ? "blackStone" : "whiteStone") : `${player === "black" ? "blackStone" : "whiteStone"}-${jewelMaterial}`;
      const notebookRotation = ((rowIndex * 7 + colIndex * 11) % 9) - 4;
      const stoneGraphic = matStone
        ? <SvgHtml tag="g" className="material-stone" html={stoneMarkup(matStone, x, y, stoneRadius, player === "black" ? 1 : 2, isLast, isWinningStone)} />
        : stoneTheme === "notebook"
        ? <g className={`notebook-stone ${player}`} transform={`translate(${x} ${y}) rotate(${notebookRotation})`} filter="url(#notebookBrush)">
            {player === "black"
              ? <><path d="M-14-10C-12-13-10-14-8-12C-1-5 6 3 14 10C16 12 14 15 11 14C3 8-5 1-13-7C-15-8-15-9-14-10Z"/><path d="M11-14C14-15 16-12 14-9C8-2 1 5-8 13C-10 15-14 13-13 10C-5 2 3-6 11-14Z"/><path className="notebook-stone-dry" d="M-11-9C-5-3 3 5 11 10M10-11C4-4-3 4-10 11"/></>
              : <><path d="M-15-2C-16-4-13-6-11-4L-2 5C3-3 8-12 13-17C15-19 18-17 16-13C11-4 6 7 1 14C0 16-3 16-5 13L-15 2C-16 1-16 0-15-2Z"/><path className="notebook-stone-dry" d="M-12-1C-8 3-4 8-1 11C4 2 9-8 14-15"/></>}
          </g>
        : stoneTheme === "terminal"
          ? <g className={`terminal-stone ${player}`}><circle cx={x} cy={y} r="15.6" className="terminal-stone-disc"/></g>
          : stoneTheme === "kawaii"
            ? <g className={`kawaii-stone ${player}`}>
                <circle cx={x} cy={y} r="15.6" fill={`url(#${stoneGradient})`} className="stone kawaii-stone-disc"/>
                <path d={`M ${x - 11} ${y - 6} Q ${x - 13} ${y - 16} ${x - 8} ${y - 13} L ${x - 4} ${y - 9} M ${x + 11} ${y - 6} Q ${x + 13} ${y - 16} ${x + 8} ${y - 13} L ${x + 4} ${y - 9}`} className="kawaii-stone-ears"/>
                {!showNumbers && <><ellipse cx={x - 5.2} cy={y - 1.1} rx="1.55" ry="2.15" className="kawaii-eye"/><ellipse cx={x + 5.2} cy={y - 1.1} rx="1.55" ry="2.15" className="kawaii-eye"/>
                <path d={`M ${x - 3} ${y + 3} Q ${x - 1.5} ${y + 6} ${x} ${y + 3.5} Q ${x + 1.5} ${y + 6} ${x + 3} ${y + 3}`} className="kawaii-mouth"/></>}
                <ellipse cx={x - 9} cy={y + 4} rx="2.6" ry="1.25" className="kawaii-blush"/><ellipse cx={x + 9} cy={y + 4} rx="2.6" ry="1.25" className="kawaii-blush"/>
                <path d={`M ${x - 6} ${y - 11} Q ${x} ${y - 14} ${x + 5} ${y - 11}`} fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" opacity=".65"/>
              </g>
          : stoneTheme === "snow"
            ? <g className={`snow-crystal-stone ${player}`}>
                <circle cx={x} cy={y} r="15.8" fill={`url(#${stoneGradient})`} className="stone snow-crystal-base"/>
                <path d={`M ${x} ${y - 15} L ${x + 10.8} ${y - 10.8} L ${x + 15} ${y} L ${x + 10.2} ${y + 11.2} L ${x} ${y + 15.4} L ${x - 10.8} ${y + 10.8} L ${x - 15.2} ${y} L ${x - 10.4} ${y - 11.1} Z`} className="snow-crystal-rim"/>
                <path d={`M ${x} ${y - 14} L ${x - 4.2} ${y - 2} L ${x - 13} ${y} L ${x - 3.5} ${y + 3.2} L ${x} ${y + 14} L ${x + 3.8} ${y + 3} L ${x + 13.4} ${y} L ${x + 3.6} ${y - 2.8} Z`} className="snow-crystal-facet"/>
                <path d={`M ${x} ${y - 10} V ${y + 10} M ${x - 8.7} ${y - 5} L ${x + 8.7} ${y + 5} M ${x + 8.7} ${y - 5} L ${x - 8.7} ${y + 5}`} className="snow-crystal-snowflake"/>
                <path d={`M ${x - 9} ${y - 10} L ${x - 4} ${y - 13.2} L ${x - 1} ${y - 9.5} L ${x - 5.5} ${y - 6.5} Z`} className="snow-crystal-glint"/>
              </g>
          : (stoneTheme === "gold-diamond" || stoneTheme === "gold" || stoneTheme === "diamond")
            ? <g className={`jewel-stone ${player} material-${jewelMaterial}`}>
                <circle cx={x} cy={y} r="15.6" fill={`url(#${stoneGradient})`} className="stone"/>
                <use href={`#jewel-facets-${jewelMaterial === "gold" ? "gold" : "diamond"}`} transform={`translate(${x} ${y})`}/>
                <circle cx={x} cy={y} r="7.5" fill="none" stroke={jewelMaterial === "gold" ? "#fff2be" : "#fff"} strokeWidth=".55" opacity=".3"/>
                <path d={`M ${x - 11} ${y - 8} L ${x - 5} ${y - 12} M ${x + 9} ${y + 7} L ${x + 6} ${y + 11}`} fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" opacity=".85"/>
              </g>
          : <circle cx={x} cy={y} r="15.6" fill={`url(#${stoneGradient})`} className={`stone ${player}`}/>;
      const motionHere = isLast && motion?.kind === "place" && motion.at === current.id;
      const motionClass = motionHere ? (dropEffect ? dropEffect.id : "") : "";
      const outlineOpacity = stoneTheme === "notebook" ? 0 : Math.max(0, (1 - stoneOpacity) * .72);
      return <g key={`stone-${rowIndex}-${colIndex}${motionHere ? `-${motion.version}` : ""}`} filter="url(#stoneShadow)" className={`stone-piece ${isWinningStone ? "winning-stone" : ""} ${motionClass}`}><g className="stone-body" transform={`translate(${x} ${y}) scale(${stoneScale}) translate(${-x} ${-y})`} style={{ opacity: stoneOpacity }}>{stoneGraphic}</g>{outlineOpacity > 0 && <circle cx={x} cy={y} r={stoneRadius + .1} className={`stone-visibility-outline ${player}`} style={{ opacity: outlineOpacity }}/>} {isWinningStone && <circle cx={x} cy={y} r={stoneRadius * 1.22} className="winning-stone-ring"/>}{isLast && showLastMove && showNumbers && <circle className={`last-move-ring ${player}`} cx={x} cy={y} r={stoneRadius * .85} fill="none" strokeWidth="1.7"/>}{showNumbers && <text x={x} y={y + stoneRadius * .28} className={`move-number ${player}${isLast && showLastMove ? " last-move-number" : ""}`} style={{ fontSize: `${Math.max(8, stoneRadius * .64) * moveNumberScale}px` }}>{number}</text>}{isLast && showLastMove && !showNumbers && !currentHasVisualMark && (stoneTheme === "notebook" ? <path d={`M ${x - stoneRadius * .45} ${y + stoneRadius * 1.08} Q ${x} ${y + stoneRadius * 1.28} ${x + stoneRadius * .52} ${y + stoneRadius * 1.02}`} className="notebook-last-mark"/> : <circle cx={x} cy={y} r={Math.max(3, stoneRadius * .25)} className="last-dot"/>)}{isLast && hasNativeAnnotation(current) && <g className="comment-indicator" aria-label="此步有注释"><path className="comment-bubble-tail" d={`M ${x + stoneRadius * .5} ${y + stoneRadius * .93} L ${x + stoneRadius * .43} ${y + stoneRadius * 1.15} L ${x + stoneRadius * .7} ${y + stoneRadius * .93} Z`}/><rect className="comment-bubble" x={x + stoneRadius * .33} y={y + stoneRadius * .48} width={stoneRadius * .74} height={stoneRadius * .48} rx={stoneRadius * .15}/><circle className="comment-dot" cx={x + stoneRadius * .52} cy={y + stoneRadius * .72} r={stoneRadius * .07}/><circle className="comment-dot" cx={x + stoneRadius * .7} cy={y + stoneRadius * .72} r={stoneRadius * .07}/><circle className="comment-dot" cx={x + stoneRadius * .88} cy={y + stoneRadius * .72} r={stoneRadius * .07}/></g>}{isLast && currentBookmarked && <g className="bookmark-indicator" aria-label="此局面已保存分支书签"><path d={`M ${x - stoneRadius} ${y - stoneRadius} h ${stoneRadius * .67} v ${stoneRadius * .8} l -${stoneRadius * .33} -${stoneRadius * .2} -${stoneRadius * .33} ${stoneRadius * .2} z`}/></g>}</g>;
    }))
  ), [staticBoardKey]);
  const boardGeometryKey = JSON.stringify([
    boardSize, margin, gap, end, gridLineWidth, coordinateFontSize, showCoordinates,
    coordLayout.topY, coordLayout.bottomY, coordLayout.leftX, coordLayout.rightX,
    matLine?.stroke ?? "", matLine?.opacity ?? 0, matLine?.star ?? "", matLine?.starOpacity ?? 0,
    starPoints,
  ]);
  const gridLayer = useMemo(() => (Array.from({ length: boardSize }, (_, index) => <g key={index} className="grid-lines" style={matLine ? { strokeWidth: gridLineWidth, stroke: matLine.stroke, opacity: matLine.opacity } : { strokeWidth: gridLineWidth }}><line x1={margin} y1={margin + index * gap} x2={end} y2={margin + index * gap}/><line x1={margin + index * gap} y1={margin} x2={margin + index * gap} y2={end}/></g>)), [boardGeometryKey]);
  const starLayer = useMemo(() => (starPoints.map(([row, col]) => <circle key={`${row}-${col}`} cx={margin + col * gap} cy={margin + row * gap} r="4.2" className="star" style={matLine ? { fill: matLine.star, opacity: matLine.starOpacity } : undefined}/>)), [boardGeometryKey]);
  const coordinateLayer = useMemo(() => (showCoordinates && Array.from({ length: boardSize }, (_, index) => <g key={`coord-${index}`} className="coordinates"><text style={{ fontSize: coordinateFontSize }} x={margin + index * gap} y={coordLayout.topY}>{columnName(index)}</text><text style={{ fontSize: coordinateFontSize }} x={margin + index * gap} y={coordLayout.bottomY}>{columnName(index)}</text><text style={{ fontSize: coordinateFontSize }} x={coordLayout.leftX} y={margin + index * gap + 3}>{boardSize - index}</text><text style={{ fontSize: coordinateFontSize }} x={coordLayout.rightX} y={margin + index * gap + 3}>{boardSize - index}</text></g>)), [boardGeometryKey]);
  return (
    <div ref={boardScrollerRef} style={boardScrollerStyle} className={`board-scroller board-${boardTheme} stones-${stoneTheme} ${largeBoard ? "is-large" : ""} ${boardZoomed ? "is-zoomed" : ""}`.trim()} data-rotation={rotation} data-mirrored={mirrored ? "true" : "false"}>
      {boardScale > 1.01 && <button type="button" className="board-zoom-reset" onClick={resetScale} aria-label="重置棋盘缩放" title="重置棋盘缩放"><RotateCw size={14}/><span>{Math.round(boardScale * 100)}%</span></button>}
      <div ref={boardCanvasRef} className="board-canvas" style={{ width: `${Math.round(boardScale * 100)}%`, minWidth: `${Math.round(boardScale * 100)}%`, maxWidth: "none" }}>
       {separateMaterialSurface && matBoard && <BoardMaterialSurface material={matBoard} boardSize={boardSize} margin={margin} gap={gap} opacity={boardOpacity} />}
       <svg id="board" ref={boardRef} className="renju-board" viewBox="0 0 572 572" role="grid" aria-label={`${boardSize}路五子棋棋盘`} style={{ width: "100%", minWidth: "100%", maxWidth: "none", ...(gestureTouchAction ? { touchAction: gestureTouchAction } : {}) }} onPointerDownCapture={(event) => { applyGestureTouch(event, "down"); }} onPointerMoveCapture={(event) => { applyGestureTouch(event, "move"); }} onPointerUpCapture={(event) => { applyGestureTouch(event, "up"); }} onPointerCancelCapture={(event) => { applyGestureTouch(event, "cancel"); }}>
        <defs>
          <radialGradient id="blackStone" cx="30%" cy="24%"><stop offset="0" stopColor="#5b5a55"/><stop offset=".42" stopColor="#242420"/><stop offset="1" stopColor="#090a09"/></radialGradient>
          <radialGradient id="whiteStone" cx="30%" cy="24%"><stop offset="0" stopColor="#fffef8"/><stop offset=".6" stopColor="#e8e2d5"/><stop offset="1" stopColor="#aaa397"/></radialGradient>
          <radialGradient id="blackStone-jade" cx="30%" cy="24%"><stop offset="0" stopColor="#6ba98a"/><stop offset=".45" stopColor="#1f5943"/><stop offset="1" stopColor="#0e2b22"/></radialGradient>
          <radialGradient id="whiteStone-jade" cx="30%" cy="24%"><stop offset="0" stopColor="#f8fffb"/><stop offset=".55" stopColor="#b8dfcd"/><stop offset="1" stopColor="#6fa88d"/></radialGradient>
          <g id="jewel-facets-gold">
            {Array.from({ length: 12 }, (_, facet) => {
              const a = facet * Math.PI / 6, b = (facet + 1) * Math.PI / 6;
              const pt = (angle: number, radius: number) => `${(Math.cos(angle) * radius).toFixed(3)},${(Math.sin(angle) * radius).toFixed(3)}`;
              return <polygon key={facet} points={`${pt(a, 14.6)} ${pt(b, 14.6)} ${pt(b, 7.5)} ${pt(a, 7.5)}`} fill={facet % 3 === 0 ? "#fff" : facet % 3 === 1 ? "#71450c" : "#fff0ad"} opacity={[.48, .27, .16, .1, .3, .45, .22, .12, .4, .2, .12, .5][facet]}/>;
            })}
          </g>
          <g id="jewel-facets-diamond">
            {Array.from({ length: 12 }, (_, facet) => {
              const a = facet * Math.PI / 6, b = (facet + 1) * Math.PI / 6;
              const pt = (angle: number, radius: number) => `${(Math.cos(angle) * radius).toFixed(3)},${(Math.sin(angle) * radius).toFixed(3)}`;
              return <polygon key={facet} points={`${pt(a, 14.6)} ${pt(b, 14.6)} ${pt(b, 7.5)} ${pt(a, 7.5)}`} fill={facet % 3 === 0 ? "#fff" : facet % 3 === 1 ? "#233344" : "#d9edfa"} opacity={[.48, .27, .16, .1, .3, .45, .22, .12, .4, .2, .12, .5][facet]}/>;
            })}
          </g>
          <radialGradient id="blackStone-yun" cx="43%" cy="38%" r="65%"><stop offset="0" stopColor="#343a35"/><stop offset=".46" stopColor="#272e29"/><stop offset=".76" stopColor="#18221c"/><stop offset=".9" stopColor="#111a14"/><stop offset="1" stopColor="#3c5140"/></radialGradient>
          <radialGradient id="whiteStone-yun" cx="43%" cy="38%" r="65%"><stop offset="0" stopColor="#f6f4e7"/><stop offset=".46" stopColor="#efedde"/><stop offset=".76" stopColor="#e5e2cd"/><stop offset=".9" stopColor="#d5d2bb"/><stop offset="1" stopColor="#aaa992"/></radialGradient>
          <radialGradient id="blackStone-ink" cx="35%" cy="28%" r="76%"><stop offset="0" stopColor="#6886b1"/><stop offset=".24" stopColor="#355a8b"/><stop offset=".56" stopColor="#173662"/><stop offset=".84" stopColor="#0b203f"/><stop offset="1" stopColor="#06152b"/></radialGradient>
          <radialGradient id="whiteStone-ink" cx="35%" cy="28%" r="76%"><stop offset="0" stopColor="#f9fcff"/><stop offset=".3" stopColor="#e7effc"/><stop offset=".6" stopColor="#c5d5ee"/><stop offset=".84" stopColor="#9bb1d1"/><stop offset="1" stopColor="#637eab"/></radialGradient>
          <radialGradient id="blackStone-porcelain" cx="28%" cy="22%"><stop offset="0" stopColor="#315f91"/><stop offset=".48" stopColor="#123f73"/><stop offset="1" stopColor="#071b36"/></radialGradient>
          <radialGradient id="whiteStone-porcelain" cx="28%" cy="22%"><stop offset="0" stopColor="#fffdf8"/><stop offset=".58" stopColor="#f3f2ea"/><stop offset="1" stopColor="#9fbaca"/></radialGradient>
          <radialGradient id="blackStone-snow" cx="25%" cy="18%"><stop offset="0" stopColor="#d9fbff"/><stop offset=".2" stopColor="#73d7ef"/><stop offset=".52" stopColor="#2479aa"/><stop offset=".8" stopColor="#0d416c"/><stop offset="1" stopColor="#051c38"/></radialGradient>
          <radialGradient id="whiteStone-snow" cx="25%" cy="18%"><stop offset="0" stopColor="#fff"/><stop offset=".25" stopColor="#e9fbff"/><stop offset=".56" stopColor="#bfe7fa"/><stop offset=".82" stopColor="#83b7da"/><stop offset="1" stopColor="#537da8"/></radialGradient>
          <radialGradient id="blackStone-blackgold" cx="27%" cy="20%"><stop offset="0" stopColor="#6f6a5d"/><stop offset=".25" stopColor="#25231f"/><stop offset=".67" stopColor="#090909"/><stop offset="1" stopColor="#010101"/></radialGradient>
          <radialGradient id="whiteStone-blackgold" cx="30%" cy="24%"><stop offset="0" stopColor="#fff9d9"/><stop offset=".24" stopColor="#f4df9a"/><stop offset=".58" stopColor="#d8b45f"/><stop offset=".84" stopColor="#bd8e35"/><stop offset="1" stopColor="#96651d"/></radialGradient>
          <radialGradient id="blackStone-pale" cx="32%" cy="26%" r="78%"><stop offset="0" stopColor="#bfc3c8"/><stop offset=".2" stopColor="#777c86"/><stop offset=".48" stopColor="#41434b"/><stop offset=".7" stopColor="#555650"/><stop offset=".86" stopColor="#292d34"/><stop offset="1" stopColor="#91969d"/></radialGradient>
          <radialGradient id="whiteStone-pale" cx="32%" cy="26%" r="78%"><stop offset="0" stopColor="#fff"/><stop offset=".28" stopColor="#f8f9fc"/><stop offset=".52" stopColor="#e2e3e8"/><stop offset=".7" stopColor="#eceae4"/><stop offset=".86" stopColor="#adb4bd"/><stop offset="1" stopColor="#f5f6f8"/></radialGradient>
          <radialGradient id="blackStone-kawaii" cx="35%" cy="28%" r="75%"><stop stopColor="#eeb0cf"/><stop offset=".35" stopColor="#bc628e"/><stop offset=".76" stopColor="#84345e"/><stop offset="1" stopColor="#652341"/></radialGradient>
          <radialGradient id="whiteStone-kawaii" cx="35%" cy="28%" r="75%"><stop stopColor="#fffefa"/><stop offset=".4" stopColor="#e5faf1"/><stop offset=".78" stopColor="#b5dfd2"/><stop offset="1" stopColor="#70aa9a"/></radialGradient>
          <radialGradient id="blackStone-aurora" cx="27%" cy="20%"><stop offset="0" stopColor="#527d86"/><stop offset=".28" stopColor="#173f49"/><stop offset=".68" stopColor="#071e2b"/><stop offset="1" stopColor="#020914"/></radialGradient>
          <radialGradient id="whiteStone-aurora" cx="27%" cy="20%"><stop className="aurora-stone-light" offset="0" stopColor="#f1ffff"/><stop className="aurora-stone-mid" offset=".44" stopColor="#75ead3"/><stop className="aurora-stone-edge" offset=".76" stopColor="#6987e8"/><stop offset="1" stopColor="#443d91"/></radialGradient>
          <linearGradient id="blackGoldBoard" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#1d1a16"/><stop offset=".48" stopColor="#080807"/><stop offset="1" stopColor="#21190f"/></linearGradient>
          <linearGradient id="paleBoard" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff"/><stop offset=".2" stopColor="#e9ecf1"/><stop offset=".38" stopColor="#fafafa"/><stop offset=".57" stopColor="#e5e3e6"/><stop offset=".73" stopColor="#f4f3ef"/><stop offset=".9" stopColor="#d6dce2"/><stop offset="1" stopColor="#f8f9fa"/></linearGradient>
          <pattern id="paleStrata" width="572" height="142" patternUnits="userSpaceOnUse"><path d="M0 30 Q140 8 286 38 T572 26 M0 34 Q140 12 286 42 T572 30" fill="none" stroke="#fff" strokeWidth="2" opacity=".45"/><path d="M0 98 Q180 58 330 102 T572 94" fill="none" stroke="#7d8794" strokeWidth=".65" opacity=".13"/></pattern>
          <linearGradient id="kawaiiBoard" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff8f2"/><stop offset=".48" stopColor="#f7dbe9"/><stop offset="1" stopColor="#decdf0"/></linearGradient>
          <linearGradient id="auroraBoard" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#061928"/><stop className="aurora-board-cyan" offset=".36" stopColor="#164e5b"/><stop className="aurora-board-green" offset=".64" stopColor="#236458"/><stop className="aurora-board-violet" offset="1" stopColor="#322b62"/></linearGradient>
          <radialGradient id="blackStone-gold" cx="28%" cy="22%"><stop offset="0" stopColor="#fff0a8"/><stop offset=".42" stopColor="#d59a22"/><stop offset="1" stopColor="#6c3d08"/></radialGradient>
          <radialGradient id="whiteStone-gold" cx="28%" cy="22%"><stop offset="0" stopColor="#fff9d7"/><stop offset=".5" stopColor="#f1c95d"/><stop offset="1" stopColor="#a96813"/></radialGradient>
          <radialGradient id="blackStone-diamond" cx="32%" cy="24%" r="82%"><stop offset="0" stopColor="#c8dce8"/><stop offset=".22" stopColor="#657b8b"/><stop offset=".48" stopColor="#26313e"/><stop offset=".76" stopColor="#0d1520"/><stop offset="1" stopColor="#02060b"/></radialGradient>
          <radialGradient id="whiteStone-diamond" cx="32%" cy="24%" r="82%"><stop offset="0" stopColor="#ffffff"/><stop offset=".3" stopColor="#f8fcff"/><stop offset=".56" stopColor="#e2eaf1"/><stop offset=".8" stopColor="#adbfce"/><stop offset="1" stopColor="#728c9e"/></radialGradient>
          <linearGradient id="goldFacet" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#fff8bd" stopOpacity=".9"/><stop offset=".3" stopColor="#f8d56b" stopOpacity=".4"/><stop offset=".62" stopColor="#9d5c09" stopOpacity=".48"/><stop offset="1" stopColor="#fff0a0" stopOpacity=".15"/></linearGradient>
          <linearGradient id="diamondFacet" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#ffffff" stopOpacity=".8"/><stop offset=".3" stopColor="#8fe7ff" stopOpacity=".28"/><stop offset=".62" stopColor="#194c72" stopOpacity=".5"/><stop offset="1" stopColor="#dffaff" stopOpacity=".2"/></linearGradient>
          <linearGradient id="jewelGlint" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#ffffff" stopOpacity=".95"/><stop offset=".35" stopColor="#ffffff" stopOpacity=".22"/><stop offset="1" stopColor="#ffffff" stopOpacity="0"/></linearGradient>
          <linearGradient id="blackStone-mono" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#000"/><stop offset="1" stopColor="#000"/></linearGradient>
          <linearGradient id="whiteStone-mono" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#fff"/><stop offset="1" stopColor="#fff"/></linearGradient>
          <pattern id="notebookPaper" width="48" height="48" patternUnits="userSpaceOnUse"><rect width="48" height="48" fill="#faf5e7"/><path d="M0 47.5H48" stroke="#8eb3c9" strokeWidth=".8" opacity=".28"/></pattern>
          <filter id="notebookBrush" x="-25%" y="-25%" width="150%" height="150%"><feTurbulence type="fractalNoise" baseFrequency=".035 .12" numOctaves="2" seed="7" result="inkNoise"/><feDisplacementMap in="SourceGraphic" in2="inkNoise" scale="1.15" xChannelSelector="R" yChannelSelector="G"/></filter>
          <filter id="stoneShadow" x="-60%" y="-60%" width="220%" height="220%"><feDropShadow dx="0" dy="3" stdDeviation="2.5" floodOpacity=".38"/></filter>
          <filter id="yunStoneShadow" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="1.1" stdDeviation=".85" floodOpacity=".28"/></filter>
          {markHighlightColor && <filter id="annotationHighlightGlow" x="-90%" y="-90%" width="280%" height="280%"><feDropShadow dx="0" dy="0" stdDeviation="1.7" floodColor={markHighlightColor} floodOpacity="1"/><feDropShadow dx="0" dy="0" stdDeviation="4" floodColor={markHighlightColor} floodOpacity=".82"/></filter>}
        </defs>
        {matBoard
          ? <>
              {!separateMaterialSurface && <SvgHtml tag="g" className="board-material" style={{ opacity: boardOpacity }} html={boardLayers(matBoard, boardSize, margin, gap)} />}
            </>
          : <rect x="4" y="4" width="564" height="564" rx="18" className="board-bg" style={{ opacity: boardOpacity }} />}
        {matStone && <>
          {!!matStone.defs && <SvgHtml tag="defs" html={matStone.defs} />}
        </>}
        {boardTheme === "pale" && <rect x="4" y="4" width="564" height="564" rx="18" fill="url(#paleStrata)" opacity={boardOpacity} pointerEvents="none"/>}
        {openingStage?.kind === "place" && openingStage.radius !== null && (() => {
          const center = Math.floor(boardSize / 2), start = center - openingStage.radius, cells = openingStage.radius * 2;
          return <rect x={margin + start * gap - gap / 2} y={margin + start * gap - gap / 2} width={(cells + 1) * gap} height={(cells + 1) * gap} rx="10" className="opening-region" aria-label={`第${openingStage.moveNumber}手允许落子区域`}/>;
        })()}
        {boardTheme === "notebook" && <line x1="57" y1="8" x2="57" y2="564" className="notebook-margin-line" aria-hidden="true"/>}
        {gridLayer}
        {starLayer}
        {coordinateLayer}
        {winningLines.map((line, index) => {
          const start = line[0], endPoint = line[line.length - 1];
          if (!start || !endPoint) return null;
          const startXY = visualXY(start), endXY = visualXY(endPoint);
          return <line key={`winning-line-${index}`} x1={startXY.x} y1={startXY.y} x2={endXY.x} y2={endXY.y} className="winning-line" aria-label="获胜五连"/>;
        })}
        {variationNodes.map((node) => {
          const point = node.move || node.anchor;
          if (!point) return null;
          const { x, y } = visualXY(point);
          const player = node.move?.player || "black";
          const isNativeLabel = isNativeRenLib || Boolean(node.renLibNativeLabel);
          const display = isNativeLabel ? null : renLibDisplayMark(node.boardText);
          const pointKey = `${point.row},${point.col}`;
          const hasDisplayMark = displayMarkKeys.has(pointKey);
          const text = hasDisplayMark
            ? ""
            : isNativeLabel
              ? (isNativeRenLib ? formatRenLibWebLabel(node.boardText, depthOf(document, current.id)) : node.boardText || "")
              : display?.displayText || "";
          const hasText = Boolean(text);
          const hasUserMark = !isNativeLabel && userDisplayMarks.some((mark) => mark.row === point.row && mark.col === point.col);
          return <g key={`variation-${node.id}`} className={`renlib-variation ${player} ${isNativeLabel ? "renlib-native-variation" : display?.displayKind || "neutral-dot"}`} data-node-id={node.id} aria-label={`变化点 ${coordinateName(point, boardSize)}`} filter={markHighlightFilter && (hasText || node.renLibMark) ? markHighlightFilter : undefined}>
            {!hasText && !hasUserMark && !hasDisplayMark && <circle cx={x} cy={y} r="7" className="renlib-variation-dot"/>}
            {node.renLibMark && !hasText && !hasUserMark && !hasDisplayMark && <circle cx={x} cy={y} r="11" className="renlib-explicit-mark"/>}
            {hasText && <text x={x} y={y} className={`renlib-variation-label ${isNativeLabel ? "renlib-native-label" : ""} ${text.length <= 1 ? "renlib-text-single" : text.length === 2 ? "renlib-text-double" : "renlib-text-compact"}`} style={isNativeLabel ? { fill: "#1d1c19" } : undefined}>{text}</text>}
          </g>;
        })}
        {stoneLayer}
        {path.filter((node) => node.move && (node.evaluation === "good" || node.evaluation === "bad" || node.evaluation === "doubtful")).map((node) => {
          const point = node.move!;
          const { x, y } = visualXY(point);
          const radius = Math.max(5.5, stoneRadius * .44);
          const cx = x + stoneRadius * .84, cy = y - stoneRadius * .84;
          return <g key={`evaluation-${node.id}`} className={`evaluation-mark ${node.evaluation}`} aria-label={`${coordinateName(point, boardSize)} 标为${evaluationLabel(node.evaluation)}`}>
            <circle cx={cx} cy={cy} r={radius}/>
            <text x={cx} y={cy + radius * .62} style={{ fontSize: `${radius * 1.45}px` }}>{node.evaluation === "good" ? "+" : node.evaluation === "bad" ? "－" : "?"}</text>
          </g>;
        })}
        {current.renLibMark && (current.move || current.anchor) && !displayMarkKeys.has(currentPointKey) && (() => {
          const point = current.move || current.anchor!;
          const { x, y } = visualXY(point);
          return <circle cx={x} cy={y} r="11" className="renlib-explicit-mark" filter={markHighlightFilter}/>;
        })()}
        {openingCandidates.map((point, index) => {
          const { x, y } = visualXY(point);
          return <g key={`opening-candidate-${point.row}-${point.col}`} className="opening-candidate" aria-label={`第5手打点 A${index + 1}`}><circle className="opening-candidate-glow" cx={x} cy={y} r={stoneRadius * 1.22}/><circle className="opening-candidate-stone" cx={x} cy={y} r={stoneRadius}/><text x={x} y={y + stoneRadius * .2}>A{index + 1}</text></g>;
        })}
        {feedback && (() => {
          const { x, y } = visualXY(feedback.position);
          return <g key={`board-feedback-${feedback.version}`} className={`board-feedback ${feedback.kind}`} aria-label={feedback.kind === "forbidden" ? "禁手位置反馈" : "非法落子反馈"}><circle cx={x} cy={y} r="20"/><line x1={x - 8} y1={y - 8} x2={x + 8} y2={y + 8}/><line x1={x + 8} y1={y - 8} x2={x - 8} y2={y + 8}/></g>;
        })()}
        <g className={`board-annotation-layer highlight-${annotationHighlight}`} filter={markHighlightFilter}>
        {nativeDisplayMarks.map((mark, index) => {
          if (!mark.label) return null;
          const { x, y } = visualXY(mark);
          const text = mark.label;
          const labelClass = `renlib-variation-label renlib-native-label ${text.length <= 1 ? "renlib-text-single" : text.length === 2 ? "renlib-text-double" : "renlib-text-compact"}`;
          return <g key={`native-mark-${index}`} data-board-mark="native" transform={`translate(${x} ${y})`}>
            <text x={0} y={0} className={labelClass} style={{ fill: "#1d1c19" }}>{text}</text>
          </g>;
        })}
        {userDisplayMarks.map((mark, index) => {
          const { x, y } = visualXY(mark);
          const style = styleForMark(mark);
          const color = mark.color || "#1d1c19";
          const label = mark.label || "";
          const textLength = Array.from(label).length;
          const labelClass = `renlib-variation-label renlib-user-label ${textLength <= 1 ? "renlib-text-single" : textLength === 2 ? "renlib-text-double" : "renlib-text-compact"}`;
          return <g key={index} data-board-mark="user" transform={`translate(${x} ${y})`}>
            <MarkShape style={style} color={color} r={stoneRadius * 1.18} label={label} labelClassName={labelClass} strokeWidth={2.5}/>
          </g>;
        })}
        </g>
        {pendingLive && pendingPoint && <circle className="board-pending-ring" {...(() => { const { x, y } = visualXY(pendingPoint); return { cx: x, cy: y }; })()} r={stoneRadius * 0.94} pointerEvents="none" aria-hidden="true" data-board-pending="1"/>}
        {Array.from({ length: boardSize }, (_, row) => Array.from({ length: boardSize }, (_, col) => {
          const point = { row, col };
          const variation = variationNodeByPoint.get(`${row},${col}`);
          const { x, y } = visualXY(point);
          const forbiddenReasonText = forbiddenByPoint.get(`${row},${col}`);
          const forbiddenGlyph = forbiddenReasonText ? (forbiddenReasonText.includes("三三") ? "三" : forbiddenReasonText.includes("四四") ? "四" : "长") : null;
          const activate = () => {
            if (disabled || isTouchGestureBlocked()) return;
            const suppressed = suppressedClickPoint.current;
            suppressedClickPoint.current = null;
            if (suppressed?.row === row && suppressed.col === col) return;
            if (variation && onVariation) onVariation(variation.id);
            else if (confirmPlacement && !board[row][col]) {
              if (pendingLive && pendingPoint?.row === row && pendingPoint.col === col) {
                setPendingPoint(null);
                onPlay(point);
              } else setPendingPoint(point);
            } else onPlay(point);
          };
          return <g key={`cell-${row}-${col}`}>
            {forbiddenGlyph && !board[row][col] && <g pointerEvents="none"><circle cx={x} cy={y} r={stoneRadius * 0.66} className="forbidden-point" fill="none"/><text x={x} y={y + stoneRadius * 0.2} textAnchor="middle" className="forbidden-point-label" style={{ fontSize: `${Math.max(9, stoneRadius * 0.5)}px`, fill: "var(--red)", fontWeight: 700 }} stroke="none">{forbiddenGlyph}</text></g>}
            <circle key={`hit-${row}-${col}`} cx={x} cy={y} r={stoneHitRadiusFor(gap, stoneSize)} className="board-hit" role="gridcell"
              data-preview={!disabled && !board[row][col] && !forbiddenGlyph ? previewPlayer : undefined}
              tabIndex={!disabled && row === tabPoint.row && col === tabPoint.col ? 0 : -1}
              onKeyDown={(event) => {
                if (disabled) return;
                const dx = Number(event.key === "ArrowRight") - Number(event.key === "ArrowLeft");
                const dy = Number(event.key === "ArrowDown") - Number(event.key === "ArrowUp");
                if (!dx && !dy && event.key !== "Enter" && event.key !== " ") return;
                event.preventDefault();
                event.stopPropagation();
                if (!dx && !dy) { if (!event.repeat) activate(); return; }
                const visual = visualPoint(point);
                const next = inverseTransformBoardPosition({ row: visual.row + dy, col: visual.col + dx }, boardSize, rotation, mirrored);
                if (next.row < 0 || next.row >= boardSize || next.col < 0 || next.col >= boardSize) return;
                setFocusPoint(next);
                boardRef.current?.querySelectorAll<SVGCircleElement>(".board-hit")[next.row * boardSize + next.col].focus();
              }}
              aria-disabled={disabled} aria-label={variation ? `切换到变化 ${coordinateName(point, boardSize)}` : `${coordinateName(point, boardSize)}${board[row][col] ? "已有棋子" : forbiddenByPoint.get(`${row},${col}`) || "空位"}`} onPointerDown={(event) => { if (disabled || isTouchGestureBlocked()) return; lastPointerX.current = event.clientX; lastPointerY.current = event.clientY; const hasStone = Boolean(board[row][col]); longPressTimer.current = window.setTimeout(() => { if (isTouchGestureBlocked()) return; suppressedClickPoint.current = point; if (shouldOpenRadialMenu({ enabled: radialMenuEnabled, hasHandler: Boolean(onRadialMenu), source: "longPress", hasStone }) && onRadialMenu) { onRadialMenu(point, lastPointerX.current, lastPointerY.current); return; } onMark(point); }, 520); }} onPointerUp={() => { if (longPressTimer.current !== null) { window.clearTimeout(longPressTimer.current); longPressTimer.current = null; } }} onPointerCancel={() => { if (longPressTimer.current !== null) { window.clearTimeout(longPressTimer.current); longPressTimer.current = null; } }} onPointerLeave={() => { if (longPressTimer.current !== null) { window.clearTimeout(longPressTimer.current); longPressTimer.current = null; } }} onPointerMove={(event) => { lastPointerX.current = event.clientX; lastPointerY.current = event.clientY; }} onClick={activate} onContextMenu={(event) => { event.preventDefault(); if (disabled) return; if (onStepBack?.()) return; if (shouldOpenRadialMenu({ enabled: radialMenuEnabled, hasHandler: Boolean(onRadialMenu), source: "contextMenu", hasStone: Boolean(board[row][col]) }) && onRadialMenu) { onRadialMenu(point, event.clientX, event.clientY); return; } onMark(point); }}/>
          </g>;
        }))}
       </svg>
       <BoardAnalysisSurface
         board={board}
         boardSize={boardSize}
         stoneRadius={stoneRadius}
         visualXY={visualXY}
         analysisCandidates={analysisCandidates}
         analysisContextKey={analysisContextKey}
         analysisCandidateMetric={analysisCandidateMetric}
         analysisCandidateDecimals={analysisCandidateDecimals}
         analysisCandidateCount={analysisCandidateCount}
         analysisShowCandidates={analysisShowCandidates}
         analysisPreviewLine={analysisPreviewLine}
         analysisPreviewSelection={analysisPreviewSelection}
         analysisPreviewGuide={analysisPreviewGuide}
         openingCandidates={openingCandidates}
       />
      </div>
      <button type="button" data-active={thinking ? "true" : "false"} className={`board-thinking-indicator ${thinkingIndicatorPosition}`} onClick={onStopThinking} role="status" aria-live="polite" aria-hidden={thinking ? undefined : "true"} tabIndex={thinking ? 0 : -1} aria-label="停止思考" title="点击停止思考"><span className="thinking-swap" aria-hidden="true"><i className="s-black"/><i className="s-white"/></span><span>思考中</span></button>
      {result && !resultDismissed && <div className={`game-result-banner ${result.kind}`} role="status" aria-live="polite"><span>{result.kind === "draw" ? "和" : result.kind === "lost" ? "负" : "胜"}</span><b>{result.label}</b>{result.kind !== "draw" && onReview && <button type="button" className="game-result-review" onClick={onReview} aria-label="复盘本局" title="存档并整局复盘：逐手评估、找败着">复盘本局</button>}<button type="button" className="game-result-dismiss" onClick={() => setResultDismissed(true)} aria-label="关闭结果提示" title="关闭"><X/></button></div>}
    </div>
  );
});
