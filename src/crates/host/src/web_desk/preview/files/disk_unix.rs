use std::{
    fs::{File, Metadata},
    path::Path,
};
pub(super) fn local_drive(_: &Path) -> bool {
    true
}
pub(super) fn ordinary(meta: &Metadata) -> bool {
    !redirect(meta)
}
pub(super) fn redirect(meta: &Metadata) -> bool {
    meta.file_type().is_symlink()
}
pub(super) fn verify(file: &File, expected: &Path) -> bool {
    use std::os::unix::fs::MetadataExt;
    let (Ok(actual), Ok(named)) = (file.metadata(), expected.symlink_metadata()) else {
        return false;
    };
    actual.nlink() == 1
        && actual.dev() == named.dev()
        && actual.ino() == named.ino()
        && expected.canonicalize().is_ok_and(|e| e == expected)
}
