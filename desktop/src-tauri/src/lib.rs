use serde::Serialize;

#[derive(Serialize)]
pub struct DesktopRuntimeInfo {
    pub app_version: &'static str,
    pub platform: &'static str,
    pub arch: &'static str,
    pub ota_channel: &'static str,
}

#[tauri::command]
fn get_desktop_runtime_info() -> DesktopRuntimeInfo {
    DesktopRuntimeInfo {
        app_version: env!("CARGO_PKG_VERSION"),
        platform: std::env::consts::OS,
        arch: std::env::consts::ARCH,
        ota_channel: "github-releases-stable",
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_shell::init())
        .invoke_handler(tauri::generate_handler![get_desktop_runtime_info])
        .run(tauri::generate_context!())
        .expect("error while running Principia Desktop application");
}
