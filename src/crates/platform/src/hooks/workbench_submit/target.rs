use super::{HashSet, Rollout, Target, Value};
use crate::hooks::workbench_questions;

impl Target {
    fn questions(&self) -> &[Value] {
        self.view["questions"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default()
    }
    pub(in crate::hooks) fn includes(&self, title: &Value) -> bool {
        self.questions().iter().any(|q| &q["question"] == title)
    }
    pub(in crate::hooks) fn unique_in(&self, candidates: &[Self]) -> bool {
        let mut titles = HashSet::new();
        self.complete
            && !self.questions().is_empty()
            && self.questions().iter().all(|q| {
                q["question"]
                    .as_str()
                    .is_some_and(|title| !title.trim().is_empty() && titles.insert(title))
                    && q["options"].as_array().is_some_and(|options| {
                        let mut seen = HashSet::new();
                        options.iter().all(|o| {
                            o["label"]
                                .as_str()
                                .is_some_and(|s| !s.trim().is_empty() && seen.insert(s))
                        })
                    })
                    && candidates
                        .iter()
                        .filter(|t| t.includes(&q["question"]))
                        .count()
                        == 1
            })
    }
    pub(super) fn still_pending(&self, log: &mut Rollout) -> bool {
        if workbench_questions::trusted(&self.path, &self.root).as_ref() != Some(&self.path)
            || log
                .refresh_from(&self.path, self.session(), &self.turn, self.prefix.as_ref())
                .is_none()
        {
            return false;
        }
        let forms = log.forms(self.session());
        forms.iter().any(|(id, v, complete)| {
            *complete && id == &self.id && v["questions"] == self.view["questions"]
        }) && forms.iter().all(|(id, v, _)| {
            id == &self.id
                || !v["questions"]
                    .as_array()
                    .is_some_and(|qs| qs.iter().any(|q| self.includes(&q["question"])))
        })
    }
    pub(super) fn expected<'a>(
        &'a self,
        decision: &'a Value,
    ) -> Result<Vec<(&'a str, &'a str, &'a str)>, String> {
        if !decision["answers"]
            .as_object()
            .is_some_and(|a| a.len() == self.questions().len())
        {
            return Err("请先回答每一道题。".into());
        }
        self.questions()
            .iter()
            .map(|q| {
                let key = q["answerKey"].as_str().ok_or("缺少问题编号。")?;
                Ok((
                    key,
                    q["question"].as_str().ok_or("缺少问题。")?,
                    super::answer_text(decision, key)?,
                ))
            })
            .collect()
    }
}
