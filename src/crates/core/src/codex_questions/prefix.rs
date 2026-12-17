//! Skip decoding a long turn's images and tool results only when the exact
//! bytes before its earliest pending call still match. The call, acceptance,
//! replies and terminal events are always decoded again on a fresh check.
use super::{File, Read, Rollout, Seek, SeekFrom};
use sha2::{Digest, Sha256};

#[derive(Clone, PartialEq)]
pub struct Prefix {
    start: u64,
    end: u64,
    digest: [u8; 32],
    session: String,
    turn: String,
}
#[derive(Default)]
pub(super) struct Index {
    pub start: u64,
    pub hash: Sha256,
}

impl Rollout {
    pub fn checkpoint(&self) -> Option<Prefix> {
        self.questions
            .values()
            .filter_map(|q| q.prefix.as_ref())
            .min_by_key(|p| p.end)
            .cloned()
    }
    pub(super) fn prefix(&self) -> Prefix {
        Prefix {
            start: self.index.start,
            end: self.offset,
            digest: self.index.hash.clone().finalize().into(),
            session: self.session.clone(),
            turn: self.turn.clone(),
        }
    }
    pub(super) fn resume(&mut self, file: &mut File, mark: &Prefix) -> Option<()> {
        if self.session != mark.session || self.turn != mark.turn || mark.end <= mark.start {
            return None;
        }
        file.seek(SeekFrom::Start(mark.start)).ok()?;
        let mut hash = Sha256::new();
        let len = mark.end - mark.start;
        if std::io::copy(&mut file.take(len), &mut hash).ok()? != len
            || <[u8; 32]>::from(hash.clone().finalize()) != mark.digest
        {
            return None;
        }
        self.offset = mark.end;
        self.index = Index {
            start: mark.start,
            hash,
        };
        self.active = true;
        Some(())
    }
    pub(super) fn add_line(
        &mut self,
        path: &std::path::Path,
        raw: &[u8],
        consumed: u64,
    ) -> Option<()> {
        if consumed == raw.len() as u64 {
            self.index.hash.update(raw);
        } else {
            // The generic line reader caps unusually large rows.
            let mut file = File::open(path).ok()?;
            file.seek(SeekFrom::Start(self.offset)).ok()?;
            if std::io::copy(&mut file.take(consumed), &mut self.index.hash).ok()? != consumed {
                return None;
            }
        }
        Some(())
    }
}
