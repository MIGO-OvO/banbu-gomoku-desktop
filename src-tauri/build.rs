fn main() {
    let mut attributes = tauri_build::Attributes::new();
    // 开发服务器直接启动调试进程，正式版由 Windows 在启动时请求提权。
    if std::env::var("PROFILE").as_deref() == Ok("release") {
        attributes = attributes.windows_attributes(
            tauri_build::WindowsAttributes::new().app_manifest(include_str!("app.manifest")),
        );
    }
    tauri_build::try_build(attributes).expect("failed to build Tauri application");
}
