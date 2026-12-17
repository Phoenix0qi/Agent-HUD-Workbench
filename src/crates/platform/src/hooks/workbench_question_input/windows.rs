use windows::core::{BOOL, PWSTR};
use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
use windows::Win32::Storage::Packaging::Appx::GetPackageFamilyName;
use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowThreadProcessId, IsWindowVisible,
};

pub(super) fn windows() -> Vec<HWND> {
    unsafe extern "system" fn collect(hwnd: HWND, data: LPARAM) -> BOOL {
        if !IsWindowVisible(hwnd).as_bool() {
            return true.into();
        }
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
            let mut family = [0u16; 128];
            let mut len = family.len() as u32;
            let result = GetPackageFamilyName(process, &mut len, Some(PWSTR(family.as_mut_ptr())));
            let _ = CloseHandle(process);
            if result.is_ok()
                && (1..=family.len()).contains(&(len as usize))
                && String::from_utf16_lossy(&family[..len as usize - 1])
                    == "OpenAI.Codex_2p2nqsd0c76g0"
            {
                (*(data.0 as *mut Vec<HWND>)).push(hwnd);
            }
        }
        true.into()
    }
    let mut windows = Vec::new();
    unsafe {
        let _ = EnumWindows(Some(collect), LPARAM(&mut windows as *mut _ as isize));
    }
    windows
}
