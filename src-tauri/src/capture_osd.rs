use serde::Deserialize;

#[derive(Deserialize, PartialEq)]
pub struct OsdFrame {
    hwnd: isize,
    pid: u32,
    size: [i32; 2],
    grid: Option<[i32; 4]>,
    point: Option<[i32; 2]>,
    status: String,
    analysis: String,
    engine: String,
}

#[tauri::command]
pub async fn capture_osd(app: tauri::AppHandle, frame: Option<OsdFrame>) -> Result<(), String> {
    #[cfg(windows)]
    {
        let (tx, rx) = tokio::sync::oneshot::channel();
        app.run_on_main_thread(move || {
            let _ = tx.send(win::update(frame));
        })
        .map_err(|e| e.to_string())?;
        rx.await.map_err(|e| e.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = (app, frame);
        Ok(())
    }
}

#[cfg(windows)]
mod win {
    use super::OsdFrame;
    use std::{
        cell::RefCell,
        mem::zeroed,
        ptr::{null, null_mut},
    };
    use windows_sys::{
        w,
        Win32::{
            Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM},
            Graphics::Gdi::*,
            System::LibraryLoader::GetModuleHandleW,
            UI::{HiDpi::GetDpiForWindow, WindowsAndMessaging::*},
        },
    };

    // HWND、定时器和绘制都归 Tauri 主线程。只在内容改变时重绘，静止局面仍跟随游戏窗口。
    thread_local! {
        static OSD: RefCell<Option<(HWND, OsdFrame)>> = const { RefCell::new(None) };
    }
    const KEY: u32 = 0x00ff00ff;
    const MINT: u32 = 0x00bbf178;
    const INK: u32 = 0x00262318;

    pub fn update(frame: Option<OsdFrame>) -> Result<(), String> {
        unsafe {
            let Some(frame) = frame else {
                if let Some((hwnd, _)) = OSD.take() {
                    DestroyWindow(hwnd);
                }
                return Ok(());
            };
            let existing = OSD.with_borrow(|osd| osd.as_ref().map(|(h, old)| (*h, *old == frame)));
            let hwnd = match existing {
                Some((_, true)) => return Ok(()),
                Some((h, false)) => h,
                None => create_window()?,
            };
            OSD.set(Some((hwnd, frame)));
            follow(hwnd, GetForegroundWindow());
            InvalidateRect(hwnd, null(), 0);
            Ok(())
        }
    }

    unsafe fn create_window() -> Result<HWND, String> {
        let class = WNDCLASSW {
            lpfnWndProc: Some(window_proc),
            hInstance: GetModuleHandleW(null()),
            lpszClassName: w!("BanbuMonitorOsd"),
            ..zeroed()
        };
        RegisterClassW(&class);
        let hwnd = CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            class.lpszClassName,
            null(),
            WS_POPUP,
            0,
            0,
            0,
            0,
            null_mut(),
            null_mut(),
            class.hInstance,
            null(),
        );
        if hwnd.is_null() {
            return Err(std::io::Error::last_os_error().to_string());
        }
        if SetLayeredWindowAttributes(hwnd, KEY, 255, LWA_COLORKEY) == 0
            || SetTimer(hwnd, 1, 60, None) == 0
        {
            let err = std::io::Error::last_os_error();
            DestroyWindow(hwnd);
            return Err(err.to_string());
        }
        Ok(hwnd)
    }

    unsafe extern "system" fn window_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        match msg {
            WM_TIMER => follow(hwnd, GetForegroundWindow()),
            WM_DPICHANGED => {
                InvalidateRect(hwnd, null(), 0);
            }
            WM_PAINT => {
                let mut ps = zeroed();
                let dc = BeginPaint(hwnd, &mut ps);
                let mut rect = zeroed();
                GetClientRect(hwnd, &mut rect);
                OSD.with_borrow(|osd| {
                    if let Some((_, frame)) = osd {
                        paint(dc, rect, GetDpiForWindow(hwnd), frame);
                    }
                });
                EndPaint(hwnd, &ps);
            }
            _ => return DefWindowProcW(hwnd, msg, w, l),
        }
        0
    }

    unsafe fn follow(hwnd: HWND, foreground: HWND) {
        let mut target: RECT = zeroed();
        let show = OSD.with_borrow(|osd| {
            let Some((_, frame)) = osd else { return false };
            let game = frame.hwnd as HWND;
            let mut pid = 0;
            game == foreground
                && IsWindowVisible(game) != 0
                && IsIconic(game) == 0
                && GetWindowThreadProcessId(game, &mut pid) != 0
                && pid == frame.pid
                && GetWindowRect(game, &mut target) != 0
                && (frame.grid.is_none() || frame.size == crate::capture::capture_size(&target))
        });
        let visible = IsWindowVisible(hwnd) != 0;
        if !show {
            if visible {
                ShowWindow(hwnd, SW_HIDE);
            }
            return;
        }
        let mut current: RECT = zeroed();
        GetWindowRect(hwnd, &mut current);
        if !visible
            || current.left != target.left
            || current.top != target.top
            || current.right != target.right
            || current.bottom != target.bottom
        {
            SetWindowPos(
                hwnd,
                HWND_TOPMOST,
                target.left,
                target.top,
                target.right - target.left,
                target.bottom - target.top,
                SWP_NOACTIVATE | SWP_SHOWWINDOW,
            );
        }
    }

    unsafe fn paint(dc: HDC, rect: RECT, dpi: u32, frame: &OsdFrame) {
        // 小窗口在高缩放显示器上也尽量把文字放在棋盘旁边。
        let side = frame
            .grid
            .map_or(rect.right, |[l, _, r, _]| l.max(rect.right - r));
        let dpi = (dpi as i32).min(side * 96 / 312).max(96);
        let px = |v: i32| (v * dpi + 48) / 96;
        let bg = CreateSolidBrush(KEY);
        FillRect(dc, &rect, bg);
        DeleteObject(bg);
        let margin = px(14);
        let mut x = margin;
        let width = px(248).min(rect.right - margin * 2);
        let mut y = px(42);
        if let Some([left, top, right, bottom]) = frame.grid {
            let step = ((right - left).min(bottom - top) / 14).max(1);
            let pad = step / 3;
            let len = (step / 2).clamp(8, px(28));
            // 对齐棋盘侧边，避开燕云右上角的说明和退出按钮。
            let space = width + 2 * margin + pad;
            if side >= space {
                x = if rect.right - right >= space {
                    right + pad + margin
                } else {
                    left - pad - margin - width
                };
                y = (top + step).max(y).min(rect.bottom - px(88) - margin);
            } else {
                let place_above = frame
                    .point
                    .map_or(top >= rect.bottom - bottom, |[_, cy]| cy > rect.bottom / 2);
                y = if place_above {
                    margin
                } else {
                    rect.bottom - px(88) - margin
                };
            }
            let brush = SelectObject(dc, GetStockObject(HOLLOW_BRUSH));
            for (color, weight) in [(INK, 5), (MINT, 2)] {
                let pen = CreatePen(PS_SOLID, px(weight), color);
                let old = SelectObject(dc, pen);
                for (cx, dx) in [(left - pad, 1), (right + pad, -1)] {
                    for (cy, dy) in [(top - pad, 1), (bottom + pad, -1)] {
                        MoveToEx(dc, cx + dx * len, cy, null_mut());
                        LineTo(dc, cx, cy);
                        LineTo(dc, cx, cy + dy * len);
                    }
                }
                if let Some([cx, cy]) = frame.point {
                    let r = (step * 2 / 5).max(5);
                    Ellipse(dc, cx - r, cy - r, cx + r + 1, cy + r + 1);
                }
                SelectObject(dc, old);
                DeleteObject(pen);
            }
            SelectObject(dc, brush);
        }

        let panel = CreateSolidBrush(INK);
        let brush = SelectObject(dc, panel);
        let pen = SelectObject(dc, GetStockObject(NULL_PEN));
        RoundRect(dc, x, y, x + width, y + px(88), px(14), px(14));
        SelectObject(dc, brush);
        SelectObject(dc, pen);
        DeleteObject(panel);
        SetBkMode(dc, TRANSPARENT as i32);
        for (line, offset, size, weight, color) in [
            (&frame.status, 6, 13, 400, MINT),
            (&frame.analysis, 29, 16, 600, 0x00ffffff),
            (&frame.engine, 55, 13, 400, 0x00e2ded6),
        ] {
            let font = CreateFontW(
                -px(size),
                0,
                0,
                0,
                weight,
                0,
                0,
                0,
                DEFAULT_CHARSET as u32,
                0,
                0,
                ANTIALIASED_QUALITY as u32,
                0,
                w!("Microsoft YaHei UI"),
            );
            let old = SelectObject(dc, font);
            SetTextColor(dc, color);
            let text: Vec<_> = line.encode_utf16().collect();
            let mut bounds = RECT {
                left: x + px(12),
                top: y + px(offset),
                right: x + width - px(10),
                bottom: y + px(offset + 25),
            };
            DrawTextW(
                dc,
                text.as_ptr(),
                text.len() as i32,
                &mut bounds,
                DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX | DT_END_ELLIPSIS,
            );
            SelectObject(dc, old);
            DeleteObject(font);
        }
    }

    #[test]
    fn overlay_follows_only_the_matching_foreground_window() {
        unsafe {
            let target = CreateWindowExW(
                WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                w!("STATIC"),
                null(),
                WS_POPUP | WS_VISIBLE,
                -8000,
                -8000,
                960,
                660,
                null_mut(),
                null_mut(),
                null_mut(),
                null(),
            );
            assert!(!target.is_null());
            let frame = |pid| OsdFrame {
                hwnd: target as isize,
                pid,
                size: [960, 660],
                grid: Some([64, 50, 624, 610]),
                point: Some([344, 330]),
                status: "已对齐 · 黑 2 / 白 2".into(),
                analysis: "黑方 · AI 推荐 H8".into(),
                engine: "KataGo GPU b18 · 400 访问".into(),
            };
            let pid = std::process::id();
            update(Some(frame(pid))).unwrap();
            let hwnd = OSD.with_borrow(|osd| osd.as_ref().unwrap().0);
            let flags = WS_EX_NOACTIVATE | WS_EX_TRANSPARENT | WS_EX_LAYERED | WS_EX_TOOLWINDOW;
            assert_eq!(GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & flags, flags);
            follow(hwnd, target);
            assert_ne!(IsWindowVisible(hwnd), 0);
            UpdateWindow(hwnd);
            let dc = GetDC(hwnd);
            assert_eq!(GetPixel(dc, 344, 330), KEY);
            assert_eq!(GetPixel(dc, 328, 330), MINT);
            assert_eq!(GetPixel(dc, 51, 44), MINT);
            assert_eq!(GetPixel(dc, 662, 52), KEY);
            assert_eq!(GetPixel(dc, 662, 94), INK);
            // 第三行由引擎信息绘制，不能被旧版两行面板裁掉。
            assert!((150..166).any(|y| (668..754).any(|x| {
                let pixel = GetPixel(dc, x, y);
                pixel != KEY && pixel != INK
            })));
            ReleaseDC(hwnd, dc);
            MoveWindow(target, -7000, -7500, 960, 660, 0);
            follow(hwnd, target);
            let mut rect = zeroed();
            GetWindowRect(hwnd, &mut rect);
            assert_eq!((rect.left, rect.top), (-7000, -7500));
            follow(hwnd, null_mut());
            assert_eq!(IsWindowVisible(hwnd), 0);
            update(Some(frame(pid + 1))).unwrap();
            follow(hwnd, target);
            assert_eq!(IsWindowVisible(hwnd), 0);
            update(Some(frame(pid))).unwrap();
            MoveWindow(target, -7000, -7500, 1280, 720, 0);
            follow(hwnd, target);
            assert_eq!(IsWindowVisible(hwnd), 0);
            update(None).unwrap();
            assert_eq!(IsWindow(hwnd), 0);
            DestroyWindow(target);
        }
    }
}
