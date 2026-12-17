//! A Windows question carousel has ONE Send. Reassemble only the original
//! call, in numeric page order. Never complete a batch with another call,
//! nor turn a partial batch into an independently sendable question.
use super::{BTreeMap, Rollout, Value};

impl Rollout {
    pub fn forms(&self, session: &str) -> Vec<(String, Value, bool)> {
        let mut groups = BTreeMap::<_, Vec<_>>::new();
        for (id, card) in self.cards(session) {
            let Some(q) = card["questions"][0]["answerKey"]
                .as_str()
                .and_then(|k| self.questions.get(k))
            else {
                continue;
            };
            groups
                .entry(q.call.as_str())
                .or_default()
                .push((q, id, card));
        }
        let mut forms = Vec::new();
        for mut pages in groups.into_values() {
            pages.sort_by_key(|(q, _, _)| q.index);
            let complete = pages
                .iter()
                .enumerate()
                .all(|(i, (q, _, _))| q.total == pages.len() && q.index == i);
            let mut pages = pages.into_iter();
            let Some((first, mut id, mut card)) = pages.next() else {
                continue;
            };
            if first.total > 1 {
                // A change to the pending subset invalidates an earlier UI ticket.
                id.push_str(if complete { ":form" } else { ":partial" });
                let mut questions = vec![card["questions"][0].take()];
                for (q, _, mut page) in pages {
                    if !complete {
                        id.push_str(&format!(":{}", q.index));
                    }
                    questions.push(page["questions"][0].take());
                }
                card["questions"] = questions.into();
            }
            forms.push((id, card, complete));
        }
        forms
    }
}
