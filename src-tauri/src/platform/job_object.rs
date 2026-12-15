#[cfg(windows)]
mod imp {
    use std::os::windows::io::AsRawHandle;
    use std::ptr::null_mut;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };

    /// Windows Job Object that terminates all assigned child engine processes
    /// automatically when the desktop app exits or crashes.
    pub struct EngineJobGuard {
        handle: HANDLE,
    }

    // SAFETY: Windows Job Object handles can be shared across threads; operations
    // are kernel-synchronized.
    unsafe impl Send for EngineJobGuard {}
    unsafe impl Sync for EngineJobGuard {}

    impl EngineJobGuard {
        pub fn new() -> Option<Self> {
            unsafe {
                let handle = CreateJobObjectW(null_mut(), null_mut());
                if handle.is_null() {
                    return None;
                }
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    handle,
                    JobObjectExtendedLimitInformation,
                    &mut info as *mut _ as *mut _,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                if ok == 0 {
                    CloseHandle(handle);
                    return None;
                }
                Some(Self { handle })
            }
        }

        pub fn assign_child(&self, child: &tokio::process::Child) -> bool {
            let Some(raw) = child.raw_handle() else {
                return false;
            };
            unsafe { AssignProcessToJobObject(self.handle, raw as HANDLE) != 0 }
        }

        #[allow(dead_code)]
        pub fn assign_std_child(&self, child: &std::process::Child) -> bool {
            let raw = child.as_raw_handle();
            unsafe { AssignProcessToJobObject(self.handle, raw as HANDLE) != 0 }
        }
    }

    impl Drop for EngineJobGuard {
        fn drop(&mut self) {
            if !self.handle.is_null() {
                unsafe {
                    CloseHandle(self.handle);
                }
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    pub struct EngineJobGuard;
    impl EngineJobGuard {
        pub fn new() -> Option<Self> {
            Some(Self)
        }
        pub fn assign_child(&self, _child: &tokio::process::Child) -> bool {
            true
        }
    }
}

pub use imp::EngineJobGuard;
