//! Open only bounded, ordinary files. Reject reparse points, links and
//! hidden files. Check the opened handle too, in case the name changed.
use super::UNAVAILABLE;
#[cfg(windows)]
mod disk_windows;
#[cfg(windows)]
use disk_windows as disk;
#[cfg(unix)]
mod disk_unix;
#[cfg(unix)]
use disk_unix as disk;
use std::{
    fs::{self, File},
    io::Read,
    path::Path,
};

pub(super) fn read(root: &Path, path: &Path, limit: usize) -> Result<Vec<u8>, String> {
    let checked = |s: &Path| -> Option<fs::Metadata> {
        let meta = s.symlink_metadata().ok()?;
        if meta.file_type().is_symlink() {
            return None;
        }
        disk::ordinary(&meta).then_some(meta)
    };
    if !disk::local_drive(root)
        || root.ancestors().any(|p| {
            p.parent().is_some()
                && p.symlink_metadata()
                    .map_or(true, |m| m.file_type().is_symlink() || disk::redirect(&m))
        })
    {
        return Err(UNAVAILABLE.into());
    }
    let root_meta = checked(root).ok_or(UNAVAILABLE)?;
    if !root_meta.is_dir() {
        return Err(UNAVAILABLE.into());
    }
    let canonical = root.canonicalize().map_err(|_| UNAVAILABLE)?;
    if canonical.parent().is_none() {
        return Err(UNAVAILABLE.into());
    }
    let mut target = canonical.clone();
    for component in path.components() {
        target.push(component);
        checked(&target).ok_or(UNAVAILABLE)?;
    }
    let size = checked(&target)
        .filter(|m| m.is_file())
        .ok_or(UNAVAILABLE)?
        .len();
    if size > limit as u64 {
        return Err(format!(
            "文件过大，仅预览 {} MiB 以内的文件。",
            limit / 1024 / 1024
        ));
    }
    let resolved = target.canonicalize().map_err(|_| UNAVAILABLE)?;
    if !resolved.starts_with(&canonical) {
        return Err(UNAVAILABLE.into());
    }
    let file = File::open(&resolved).map_err(|_| UNAVAILABLE)?;
    if !disk::verify(&file, &resolved) || !file.metadata().is_ok_and(|m| m.is_file()) {
        return Err(UNAVAILABLE.into());
    }
    let mut bytes = Vec::with_capacity(size as usize);
    file.take(limit as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| UNAVAILABLE)?;
    if bytes.len() > limit {
        return Err(UNAVAILABLE.into());
    }
    Ok(bytes)
}
