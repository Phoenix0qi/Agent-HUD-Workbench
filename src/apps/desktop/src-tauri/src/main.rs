#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
mod portable;

#[cfg(not(windows))]
mod portable {
    pub(super) fn run(context: tauri::Context<tauri::Wry>) {
        agent_hud_host::run_with_context(context, None);
    }
}

fn main() {
    portable::run(tauri::generate_context!());
}
