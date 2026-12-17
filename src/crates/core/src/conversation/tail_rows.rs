use super::*;

/// A previous-page cursor addresses a line, so keep all chat messages from
/// the line that straddles the requested row limit together.
#[derive(Default)]
pub(super) struct TailRows {
    rows: VecDeque<(u64, Value)>,
    discarded: bool,
}

impl TailRows {
    pub fn push(&mut self, offset: u64, row: Value) {
        self.rows.push_back((offset, row));
    }

    pub fn len(&self) -> usize {
        self.rows.len()
    }

    pub fn trim(&mut self, limit: usize, chat: bool) {
        if self.rows.len() <= limit {
            return;
        }
        let cut = self.rows.len() - limit;
        let boundary = self.rows[cut].0;
        let count = if chat {
            self.rows
                .iter()
                .take(cut)
                .take_while(|r| r.0 < boundary)
                .count()
        } else {
            cut
        };
        self.discarded |= count > 0;
        self.rows.drain(..count);
    }

    pub fn finish(self, skipped: Option<u64>) -> (Vec<Value>, Option<u64>) {
        let previous = if self.discarded {
            self.rows.front().map(|r| r.0)
        } else {
            skipped
        };
        (
            self.rows.into_iter().map(|(_, row)| row).collect(),
            previous,
        )
    }
}
