use std::{
    fs::{File, Metadata},
    os::windows::fs::MetadataExt,
    path::Path,
};
pub(super) fn ordinary(meta: &Metadata) -> bool {
    // Hidden, System, Offline or ReparsePoint (junctions included).
    meta.file_attributes() & (2 | 4 | 0x1000 | 0x400) == 0
}
pub(super) fn redirect(meta: &Metadata) -> bool {
    meta.file_attributes() & 0x400 != 0
}
pub(super) fn local_drive(root: &Path) -> bool {
    use ::windows::{core::PCWSTR, Win32::Storage::FileSystem::GetDriveTypeW};
    use std::os::windows::ffi::OsStrExt;
    let Some(drive) = root.ancestors().last() else {
        return false;
    };
    let wide = drive
        .as_os_str()
        .encode_wide()
        .chain([0])
        .collect::<Vec<_>>();
    matches!(unsafe { GetDriveTypeW(PCWSTR(wide.as_ptr())) }, 2 | 3 | 6)
}

pub(super) fn verify(file: &File, expected: &Path) -> bool {
    use ::windows::Win32::{
        Foundation::HANDLE,
        Storage::FileSystem::{
            GetFileInformationByHandle, GetFinalPathNameByHandleW, BY_HANDLE_FILE_INFORMATION,
            FILE_NAME_NORMALIZED,
        },
    };
    use std::{ffi::OsString, os::windows::ffi::OsStringExt, os::windows::io::AsRawHandle};
    let handle = HANDLE(file.as_raw_handle());
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    let mut name = vec![0u16; 32768];
    unsafe {
        if GetFileInformationByHandle(handle, &mut info).is_err()
            || info.nNumberOfLinks != 1
            || info.dwFileAttributes & (2 | 4 | 0x400 | 0x1000) != 0
        {
            return false;
        }
        let n = GetFinalPathNameByHandleW(handle, &mut name, FILE_NAME_NORMALIZED) as usize;
        n > 0 && n < name.len() && Path::new(&OsString::from_wide(&name[..n])) == expected
    }
}
