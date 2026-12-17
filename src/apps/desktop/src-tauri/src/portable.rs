//! The portable Windows UI starts a verified copy from LocalAppData. The
//! workspace can live under OneDrive, where this WebView2 runtime can fail
//! before a window is created. CLI routes keep the original executable.
use sha2::{Digest, Sha256};
use std::{
    ffi::OsString,
    fs::{self, File},
    io,
    path::{Path, PathBuf},
    process::Command,
};

pub(super) fn run(context: tauri::Context<tauri::Wry>) {
    if context.config().identifier == "app.agenthud.sessionchat" {
        if let Some(executable) = installed_executable() {
            agent_hud_host::run_with_options(
                context,
                None,
                agent_hud_host::HostOptions {
                    canonical_executable: Some(executable),
                },
            );
            return;
        }
        let arguments: Vec<_> = std::env::args_os().skip(1).collect();
        if is_ui(&arguments) {
            match launch(&arguments) {
                Ok(true) => return,
                Ok(false) => {}
                Err(error) => {
                    startup_error(&error);
                    std::process::exit(1);
                }
            }
        }
    }
    agent_hud_host::run_with_context(context, None);
}

const NAMES: [&str; 3] = ["Agent HUD.exe", "agent-hud-engine.exe", "agent-hud-mcp.exe"];
type FileHashes = [[u8; 32]; 3];

/// Only the fixed per-user installation can own persistent client registration.
/// A portable copy keeps using its private cache, even if an installation exists.
pub(super) fn installed_executable() -> Option<PathBuf> {
    let executable = std::env::current_exe().ok()?;
    let local = dirs::data_local_dir()?;
    is_installed_at(&executable, &local).then_some(executable)
}

fn is_installed_at(executable: &Path, local: &Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    const REPARSE_POINT: u32 = 0x400;
    let directory = local.join("Agent HUD");
    let expected = directory.join(NAMES[0]);
    executable == expected
        && fs::symlink_metadata(&directory)
            .is_ok_and(|m| m.is_dir() && m.file_attributes() & REPARSE_POINT == 0)
        && fs::symlink_metadata(&expected)
            .is_ok_and(|m| m.is_file() && m.file_attributes() & REPARSE_POINT == 0)
}

pub(super) fn is_ui(arguments: &[OsString]) -> bool {
    let mut args = arguments.iter();
    while let Some(flag) = args.next() {
        if flag == "--demo-script" {
            // A missing value is still a demo invocation. The host reports it.
            if args
                .next()
                .is_some_and(|name| name.to_string_lossy().starts_with("--"))
            {
                return false;
            }
        } else if flag != "--demo" {
            return false;
        }
    }
    true
}

fn at(path: &Path, error: io::Error) -> io::Error {
    io::Error::new(error.kind(), format!("{}: {error}", path.display()))
}

fn file_hash(path: &Path) -> io::Result<[u8; 32]> {
    let file = File::open(path).map_err(|e| at(path, e))?;
    let mut input = io::BufReader::with_capacity(128 * 1024, file);
    let mut hash = Sha256::new();
    io::copy(&mut input, &mut hash).map_err(|e| at(path, e))?;
    Ok(hash.finalize().into())
}

fn paths(executable: &Path) -> io::Result<[PathBuf; 3]> {
    let folder = executable
        .parent()
        .ok_or_else(|| io::Error::other("程序路径缺少父目录"))?;
    Ok([
        executable.to_owned(),
        folder.join(NAMES[1]),
        folder.join(NAMES[2]),
    ])
}

fn hashes(files: &[PathBuf; 3]) -> io::Result<FileHashes> {
    Ok([
        file_hash(&files[0])?,
        file_hash(&files[1])?,
        file_hash(&files[2])?,
    ])
}

fn package_id(hashes: &FileHashes) -> String {
    let mut package = Sha256::new();
    for (name, hash) in NAMES.iter().zip(hashes) {
        package.update(name.as_bytes());
        package.update([0]);
        package.update(hash);
    }
    format!("{:x}", package.finalize())
}

fn matches(directory: &Path, expected: &FileHashes) -> io::Result<bool> {
    for (name, hash) in NAMES.iter().zip(expected) {
        match file_hash(&directory.join(name)) {
            Ok(actual) if actual == *hash => {}
            Ok(_) => return Ok(false),
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
            Err(error) => return Err(error),
        }
    }
    Ok(true)
}

fn stage(
    files: &[PathBuf; 3],
    root: &Path,
    expected: &FileHashes,
) -> io::Result<tempfile::TempDir> {
    let staged = tempfile::Builder::new()
        .prefix(".install-")
        .tempdir_in(root)?;
    for (name, source) in NAMES.iter().zip(files) {
        fs::copy(source, staged.path().join(name)).map_err(|e| at(source, e))?;
    }
    if !matches(staged.path(), expected)? {
        return Err(io::Error::other("程序文件在复制期间发生变化，请重试。"));
    }
    Ok(staged)
}

/// Returns None when this process is already the verified cached UI.
fn prepare(executable: &Path, root: &Path) -> io::Result<Option<PathBuf>> {
    let source = executable.canonicalize().map_err(|e| at(executable, e))?;
    let files = paths(&source)?;
    let expected = hashes(&files)?;
    let id = package_id(&expected);
    fs::create_dir_all(root).map_err(|e| at(root, e))?;
    let canonical_root = root.canonicalize()?;
    let mut staged = None;
    for generation in 0u32.. {
        let name = if generation == 0 {
            id.clone()
        } else {
            format!("{id}-{generation}")
        };
        let directory = root.join(&name);
        let target = directory.join(NAMES[0]);
        if source == canonical_root.join(name).join(NAMES[0]) {
            return Ok(None);
        }
        if directory.try_exists()? {
            if matches(&directory, &expected)? {
                return Ok(Some(target));
            }
            // A damaged generation might still be running. Leave it intact.
            continue;
        }
        if staged.is_none() {
            staged = Some(stage(&files, root, &expected)?);
        }
        let staging_path = staged.as_ref().expect("a staged package").path();
        match fs::rename(staging_path, &directory) {
            Ok(()) => return Ok(Some(target)),
            Err(error) => {
                // A parallel launcher may have completed the same package first.
                if !directory.try_exists()? {
                    return Err(at(&directory, error));
                }
                if matches(&directory, &expected)? {
                    return Ok(Some(target));
                }
            }
        }
    }
    Err(io::Error::other("无法分配运行缓存目录。"))
}

pub(super) fn launch(arguments: &[OsString]) -> io::Result<bool> {
    let root = dirs::data_local_dir()
        .ok_or_else(|| io::Error::other("无法找到当前用户的 LocalAppData 目录。"))?
        .join("app.agenthud.sessionchat")
        .join("runtime");
    let Some(target) = prepare(&std::env::current_exe()?, &root)? else {
        return Ok(false);
    };
    // Command inherits the caller's working directory and environment; in
    // particular a relative --demo-script still resolves beside its caller.
    Command::new(&target)
        .args(arguments)
        .spawn()
        .map_err(|e| at(&target, e))?;
    Ok(true)
}

pub(super) fn startup_error(error: &io::Error) {
    use windows::{
        core::HSTRING,
        Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK},
    };
    let message = format!("无法启动 Agent HUD 会话工作台。\n\n{error}");
    eprintln!("{message}");
    // The desktop subsystem has no console when launched from Explorer.
    unsafe {
        let _ = MessageBoxW(
            None,
            &HSTRING::from(message),
            &HSTRING::from("Agent HUD 会话工作台"),
            MB_ICONERROR | MB_OK,
        );
    }
}

#[cfg(test)]
mod tests;
