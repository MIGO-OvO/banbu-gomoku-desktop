use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureWindowInfo {
    pub hwnd: isize,
    pub title: String,
    pub width: i32,
    pub height: i32,
    pub minimized: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturedImageResult {
    pub data_url: String,
    pub width: i32,
    pub height: i32,
}

#[cfg(windows)]
mod win_impl {
    use super::{CaptureWindowInfo, CapturedImageResult};
    use std::ffi::OsString;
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
            width,
            height,
        }
    }

    pub fn capture_window(hwnd_raw: isize) -> Result<CapturedImageResult, String> {
        let hwnd = hwnd_raw as HWND;
        unsafe {
            if IsIconic(hwnd) != 0 {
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

            // Try PrintWindow with PW_RENDERFULLCONTENT first (captures obscured/HW windows),
            // then fall back to BitBlt from screen coordinates.
            let printed = PrintWindow(hwnd, mem_dc, PW_RENDERFULLCONTENT) != 0;
            if !printed {
                let _ = BitBlt(mem_dc, 0, 0, width, height, screen_dc, rect.left, rect.top, SRCCOPY);
            }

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

            SelectObject(mem_dc, old_obj);
            DeleteObject(bitmap);
            DeleteDC(mem_dc);
            ReleaseDC(std::ptr::null_mut(), screen_dc);

            if rows == 0 {
                return Err("窗口图像读取失败。".to_string());
            }
            Ok(encode_bmp_data_url(width, height, &buf))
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
pub async fn capture_window_image(hwnd: isize) -> Result<CapturedImageResult, String> {
    #[cfg(windows)]
    {
        tauri::async_runtime::spawn_blocking(move || win_impl::capture_window(hwnd))
            .await
            .map_err(|e| format!("窗口捕获任务异常: {e}"))?
    }
    #[cfg(not(windows))]
    {
        let _ = hwnd;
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
