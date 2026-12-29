use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureWindowInfo {
    pub hwnd: isize,
    pub pid: u32,
    pub title: String,
    pub width: i32,
    pub height: i32,
    pub minimized: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturedImageResult {
    pub data_url: String,
    pub frame_id: Option<String>,
    pub width: i32,
    pub height: i32,
}

#[derive(serde::Deserialize)]
pub struct WindowMonitor {
    pid: u32,
    previous: Option<String>,
}

#[cfg(windows)]
mod win_impl {
    use super::{CaptureWindowInfo, CapturedImageResult, WindowMonitor};
    use std::ffi::OsString;
    use std::hash::{DefaultHasher, Hash, Hasher};
    use std::os::windows::ffi::OsStringExt;
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
    use windows_sys::Win32::Graphics::Gdi::{
        BitBlt, CreateCompatibleBitmap, CreateCompatibleDC, DeleteDC, DeleteObject, GetDC,
        GetDIBits, ReleaseDC, SelectObject, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
        HDC, SRCCOPY,
    };
    use windows_sys::Win32::System::Threading::GetCurrentProcessId;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetSystemMetrics, GetWindowRect, GetWindowTextLengthW, GetWindowTextW,
        GetWindowThreadProcessId, IsIconic, IsWindowVisible, SM_CXSCREEN, SM_CYSCREEN,
    };

    #[link(name = "user32")]
    extern "system" {
        fn PrintWindow(hwnd: HWND, hdc_blt: HDC, n_flags: u32) -> BOOL;
    }

    const PW_RENDERFULLCONTENT: u32 = 0x0000_0002;

    struct EnumState {
        self_pid: u32,
        windows: Vec<CaptureWindowInfo>,
    }

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let state = &mut *(lparam as *mut EnumState);
        if IsWindowVisible(hwnd) == 0 {
            return 1;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == state.self_pid {
            return 1;
        }
        let len = GetWindowTextLengthW(hwnd);
        if len <= 0 {
            return 1;
        }
        let mut buf = vec![0u16; (len + 1) as usize];
        let copied = GetWindowTextW(hwnd, buf.as_mut_ptr(), len + 1);
        if copied <= 0 {
            return 1;
        }
        let title = OsString::from_wide(&buf[..copied as usize])
            .to_string_lossy()
            .trim()
            .to_string();
        if title.is_empty()
            || title == "Program Manager"
            || title == "Windows Input Experience"
            || title == "Microsoft Text Input Application"
        {
            return 1;
        }
        let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        if GetWindowRect(hwnd, &mut rect) == 0 {
            return 1;
        }
        let width = (rect.right - rect.left).max(0);
        let height = (rect.bottom - rect.top).max(0);
        let minimized = IsIconic(hwnd) != 0;
        if !minimized && (width < 120 || height < 120) {
            return 1;
        }
        state.windows.push(CaptureWindowInfo {
            hwnd: hwnd as isize,
            pid,
            title,
            width,
            height,
            minimized,
        });
        1
    }

    pub fn list_windows() -> Vec<CaptureWindowInfo> {
        let mut state = EnumState {
            self_pid: unsafe { GetCurrentProcessId() },
            windows: Vec::new(),
        };
        unsafe {
            EnumWindows(Some(enum_proc), &mut state as *mut EnumState as LPARAM);
        }
        state.windows
    }

    fn base64_encode(input: &[u8]) -> String {
        const TABLE: &[u8; 64] =
            b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
        let mut i = 0;
        while i < input.len() {
            let b0 = input[i] as u32;
            let b1 = if i + 1 < input.len() { input[i + 1] as u32 } else { 0 };
            let b2 = if i + 2 < input.len() { input[i + 2] as u32 } else { 0 };
            let triple = (b0 << 16) | (b1 << 8) | b2;
            out.push(TABLE[((triple >> 18) & 0x3f) as usize] as char);
            out.push(TABLE[((triple >> 12) & 0x3f) as usize] as char);
            out.push(if i + 1 < input.len() {
                TABLE[((triple >> 6) & 0x3f) as usize] as char
            } else {
                '='
            });
            out.push(if i + 2 < input.len() {
                TABLE[(triple & 0x3f) as usize] as char
            } else {
                '='
            });
            i += 3;
        }
        out
    }

    fn encode_bmp_data_url(width: i32, height: i32, bgr_rows: &[u8]) -> CapturedImageResult {
        let row_stride = ((width * 3 + 3) & !3) as usize;
        let pixel_size = row_stride * (height as usize);
        let file_size = 54 + pixel_size;
        let mut bmp = Vec::with_capacity(file_size);
        // BITMAPFILEHEADER (14 bytes)
        bmp.extend_from_slice(b"BM");
        bmp.extend_from_slice(&(file_size as u32).to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&54u32.to_le_bytes());
        // BITMAPINFOHEADER (40 bytes), positive height = bottom-up DIB
        bmp.extend_from_slice(&40u32.to_le_bytes());
        bmp.extend_from_slice(&width.to_le_bytes());
        bmp.extend_from_slice(&height.to_le_bytes());
        bmp.extend_from_slice(&1u16.to_le_bytes());
        bmp.extend_from_slice(&24u16.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&(pixel_size as u32).to_le_bytes());
        bmp.extend_from_slice(&2835u32.to_le_bytes());
        bmp.extend_from_slice(&2835u32.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(&0u32.to_le_bytes());
        bmp.extend_from_slice(bgr_rows);

        CapturedImageResult {
            data_url: format!("data:image/bmp;base64,{}", base64_encode(&bmp)),
            frame_id: None,
            width,
            height,
        }
    }

    pub fn capture_window(
        hwnd_raw: isize,
        monitor: Option<WindowMonitor>,
    ) -> Result<Option<CapturedImageResult>, String> {
        let hwnd = hwnd_raw as HWND;
        unsafe {
            if let Some(target) = &monitor {
                let mut pid = 0;
                if GetWindowThreadProcessId(hwnd, &mut pid) == 0 || pid != target.pid {
                    return Err("目标窗口已关闭，请刷新列表后重新选择。".into());
                }
                if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
                    return Ok(None);
                }
            } else if IsIconic(hwnd) != 0 {
                return Err("目标窗口已最小化，请先还原该窗口后再抓取。".to_string());
            }
            let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
            if GetWindowRect(hwnd, &mut rect) == 0 {
                return Err("无法读取目标窗口位置（可能已关闭）。".to_string());
            }
            let width = (rect.right - rect.left).clamp(1, 3840);
            let height = (rect.bottom - rect.top).clamp(1, 2160);
            let screen_dc = GetDC(std::ptr::null_mut());
            if screen_dc.is_null() {
                return Err("无法获取屏幕绘制上下文。".to_string());
            }
            let mem_dc = CreateCompatibleDC(screen_dc);
            let bitmap = CreateCompatibleBitmap(screen_dc, width, height);
            let old_obj = SelectObject(mem_dc, bitmap);

            // Only a one-off screenshot may fall back to pixels from overlapping windows.
            let captured = !old_obj.is_null()
                && (PrintWindow(hwnd, mem_dc, PW_RENDERFULLCONTENT) != 0
                    || (monitor.is_none()
                        && BitBlt(mem_dc, 0, 0, width, height, screen_dc, rect.left, rect.top, SRCCOPY) != 0));
            SelectObject(mem_dc, old_obj);

            let row_stride = ((width * 3 + 3) & !3) as usize;
            let mut buf = vec![0u8; row_stride * (height as usize)];
            let mut bi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: height,
                    biPlanes: 1,
                    biBitCount: 24,
                    biCompression: BI_RGB,
                    biSizeImage: buf.len() as u32,
                    biXPelsPerMeter: 0,
                    biYPelsPerMeter: 0,
                    biClrUsed: 0,
                    biClrImportant: 0,
                },
                bmiColors: [std::mem::zeroed(); 1],
            };
            let rows = GetDIBits(
                mem_dc,
                bitmap,
                0,
                height as u32,
                buf.as_mut_ptr() as *mut _,
                &mut bi,
                DIB_RGB_COLORS,
            );

            DeleteObject(bitmap);
            DeleteDC(mem_dc);
            ReleaseDC(std::ptr::null_mut(), screen_dc);

            if !captured || rows != height {
                return Err("窗口图像读取失败。".to_string());
            }
            let frame_id = if let Some(target) = monitor {
                let mut hash = DefaultHasher::new();
                (width, height, &buf).hash(&mut hash);
                let id = hash.finish().to_string();
                if target.previous.as_ref() == Some(&id) {
                    return Ok(Some(CapturedImageResult {
                        data_url: String::new(),
                        width,
                        height,
                        frame_id: Some(id),
                    }));
                }
                Some(id)
            } else {
                None
            };
            let mut frame = encode_bmp_data_url(width, height, &buf);
            frame.frame_id = frame_id;
            Ok(Some(frame))
        }
    }

    pub fn capture_screen() -> Result<CapturedImageResult, String> {
        unsafe {
            let width = GetSystemMetrics(SM_CXSCREEN).clamp(1, 3840);
            let height = GetSystemMetrics(SM_CYSCREEN).clamp(1, 2160);
            let screen_dc = GetDC(std::ptr::null_mut());
            if screen_dc.is_null() {
                return Err("无法获取屏幕绘制上下文。".to_string());
            }
            let mem_dc = CreateCompatibleDC(screen_dc);
            let bitmap = CreateCompatibleBitmap(screen_dc, width, height);
            let old_obj = SelectObject(mem_dc, bitmap);
            let ok = BitBlt(mem_dc, 0, 0, width, height, screen_dc, 0, 0, SRCCOPY) != 0;
            let row_stride = ((width * 3 + 3) & !3) as usize;
            let mut buf = vec![0u8; row_stride * (height as usize)];
            let mut bi = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: width,
                    biHeight: height,
                    biPlanes: 1,
                    biBitCount: 24,
                    biCompression: BI_RGB,
                    biSizeImage: buf.len() as u32,
                    biXPelsPerMeter: 0,
                    biYPelsPerMeter: 0,
                    biClrUsed: 0,
                    biClrImportant: 0,
                },
                bmiColors: [std::mem::zeroed(); 1],
            };
            let rows = if ok {
                GetDIBits(
                    mem_dc,
                    bitmap,
                    0,
                    height as u32,
                    buf.as_mut_ptr() as *mut _,
                    &mut bi,
                    DIB_RGB_COLORS,
                )
            } else {
                0
            };
            SelectObject(mem_dc, old_obj);
            DeleteObject(bitmap);
            DeleteDC(mem_dc);
            ReleaseDC(std::ptr::null_mut(), screen_dc);
            if !ok || rows == 0 {
                return Err("屏幕截图失败。".to_string());
            }
            Ok(encode_bmp_data_url(width, height, &buf))
        }
    }
}

#[tauri::command]
pub async fn capture_list_windows() -> Result<Vec<CaptureWindowInfo>, String> {
    #[cfg(windows)]
    {
        Ok(win_impl::list_windows())
    }
    #[cfg(not(windows))]
    {
        Ok(Vec::new())
    }
}

#[tauri::command]
pub async fn capture_window_image(
    hwnd: isize,
    monitor: Option<WindowMonitor>,
) -> Result<Option<CapturedImageResult>, String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || win_impl::capture_window(hwnd, monitor))
            .await
            .map_err(|e| format!("窗口捕获任务异常: {e}"))?
    }
    #[cfg(not(windows))]
    {
        let _ = (hwnd, monitor);
        Err("当前平台暂不支持窗口截图".to_string())
    }
}

#[tauri::command]
pub async fn capture_screen_image() -> Result<CapturedImageResult, String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(win_impl::capture_screen)
            .await
            .map_err(|e| format!("屏幕捕获任务异常: {e}"))?
    }
    #[cfg(not(windows))]
    {
        Err("当前平台暂不支持屏幕截图".to_string())
    }
}

#[cfg(all(test, windows))]
#[test]
fn monitor_own_test_window() {
    use std::ptr::null_mut;
    use windows_sys::Win32::UI::WindowsAndMessaging::*;
    unsafe {
        let hwnd = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, windows_sys::w!("STATIC"),
            windows_sys::w!("Monitor sample"), WS_POPUP | WS_VISIBLE,
            -8000, -8000, 340, 280, null_mut(), null_mut(), null_mut(), null_mut());
        assert!(!hwnd.is_null());
        let read = |pid, previous| {
            win_impl::capture_window(hwnd as isize, Some(WindowMonitor { pid, previous }))
        };
        let pid = std::process::id();
        assert!(read(pid + 1, None).is_err());
        let first = read(pid, None).unwrap().unwrap();
        assert!(first.data_url.starts_with("data:image/bmp;base64,Qk"));
        assert_eq!((first.width, first.height), (340, 280));
        let unchanged = read(pid, first.frame_id.clone()).unwrap().unwrap();
        assert!(unchanged.data_url.is_empty());
        SetWindowTextW(hwnd, windows_sys::w!("Changed"));
        let changed = read(pid, first.frame_id).unwrap().unwrap();
        assert!(!changed.data_url.is_empty());
        ShowWindow(hwnd, SW_HIDE);
        assert!(read(pid, None).unwrap().is_none());
        ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        assert!(read(pid, None).unwrap().is_some());
        DestroyWindow(hwnd);
        assert!(read(pid, None).is_err());
    }
}
