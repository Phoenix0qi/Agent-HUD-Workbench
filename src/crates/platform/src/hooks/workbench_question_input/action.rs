use super::controls::Card;
use super::{Choice, Question, Result, BSTR, UNAVAILABLE};
use std::{thread, time::Duration};
use windows::Win32::UI::Accessibility::*;

impl Card {
    /// The review pass never writes. The fill pass can change only an empty
    /// field or an identical draft, and the last pass can only check it.
    pub(super) fn act(
        &self,
        question: &Question<'_>,
        choice: Choice<'_>,
        phase: Phase,
        verify: &dyn Fn() -> bool,
        on_send: &mut dyn FnMut(),
    ) -> Result<()> {
        unsafe { self.perform(question, choice, phase, verify, on_send) }
    }
    unsafe fn perform(
        &self,
        question: &Question<'_>,
        choice: Choice<'_>,
        phase: Phase,
        verify: &dyn Fn() -> bool,
        on_send: &mut dyn FnMut(),
    ) -> Result<()> {
        if !self.still_shows(question) {
            return Err(UNAVAILABLE.into());
        }
        let writing = matches!(phase, Phase::Fill | Phase::Single);
        let stale = |_| UNAVAILABLE.to_string();
        let input: IUIAutomationValuePattern = self
            .edit
            .GetCurrentPatternAs(UIA_ValuePatternId)
            .map_err(stale)?;
        let draft = input.CurrentValue().map_err(stale)?.to_string();
        let displayed = |raw: &str, expected: &str| {
            raw == expected
                || raw.strip_suffix("\r\n").or_else(|| raw.strip_suffix('\n')) == Some(expected)
        };
        let placeholder = self.edit.CurrentName().map_err(stale)?.to_string();
        let blank = displayed(&draft, "")
            || (displayed(&draft, &placeholder)
                && !self.send.CurrentIsEnabled().map_err(stale)?.as_bool());
        match choice {
            Choice::Radio(i) => {
                if !blank {
                    return Err("原题已有输入，请在 Codex 确认草稿。".into());
                }
                let radio = self.options.get(i).ok_or(UNAVAILABLE)?;
                let select: IUIAutomationSelectionItemPattern = radio
                    .GetCurrentPatternAs(UIA_SelectionItemPatternId)
                    .map_err(stale)?;
                let click: IUIAutomationInvokePattern = radio
                    .GetCurrentPatternAs(UIA_InvokePatternId)
                    .map_err(stale)?;
                if phase == Phase::Review {
                    return Ok(());
                }
                if writing && !select.CurrentIsSelected().map_err(stale)?.as_bool() {
                    click.Invoke().map_err(|_| "Codex 未接受所选选项。")?;
                }
                if !ready(|| select.CurrentIsSelected().is_ok_and(|b| b.as_bool())) {
                    return Err("Codex 尚未选中该选项，请核对原题。".into());
                }
            }
            Choice::Text(text) => {
                if !blank && !displayed(&draft, text) {
                    return Err("原题已有输入，请在 Codex 确认草稿。".into());
                }
                if input.CurrentIsReadOnly().map_err(stale)?.as_bool() {
                    return Err(UNAVAILABLE.into());
                }
                if phase == Phase::Review {
                    return Ok(());
                }
                if writing && !displayed(&draft, text) {
                    input
                        .SetValue(&BSTR::from(text))
                        .map_err(|_| "Codex 未接受输入的文字。")?;
                }
                if !ready(|| {
                    input
                        .CurrentValue()
                        .is_ok_and(|v| displayed(&v.to_string(), text))
                }) {
                    return Err("Codex 未显示输入的答案。".into());
                }
            }
        }
        // On the last page Send may stay disabled until the earlier pages
        // have an answer too. Never click that button while filling a page.
        if phase == Phase::Fill || !question.last() {
            return if self.still_shows(question) && verify() {
                Ok(())
            } else {
                Err(UNAVAILABLE.into())
            };
        }
        if ready(|| self.send.CurrentIsEnabled().is_ok_and(|v| v.as_bool()))
            && !self.send.CurrentIsOffscreen().map_err(stale)?.as_bool()
        {
            let submit: IUIAutomationInvokePattern = self
                .send
                .GetCurrentPatternAs(UIA_InvokePatternId)
                .map_err(stale)?;
            if !verify() {
                return Err(UNAVAILABLE.into());
            }
            // The owner can still be typing or changing a radio selection
            // during the rollout check. Re-read the form at the point of use.
            let now = input.CurrentValue().map_err(stale)?.to_string();
            let unchanged = match choice {
                Choice::Radio(i) => {
                    let radio = self.options.get(i).ok_or(UNAVAILABLE)?;
                    let select: IUIAutomationSelectionItemPattern = radio
                        .GetCurrentPatternAs(UIA_SelectionItemPatternId)
                        .map_err(stale)?;
                    select.CurrentIsSelected().map_err(stale)?.as_bool()
                        && (displayed(&now, "") || (blank && now == draft))
                }
                Choice::Text(text) => displayed(&now, text),
            };
            if !unchanged
                || !self.send.CurrentIsEnabled().map_err(stale)?.as_bool()
                || self.send.CurrentIsOffscreen().map_err(stale)?.as_bool()
            {
                return Err("原题中的选择或文字已变化，未发送。请核对后再提交。".into());
            }
            if !self.still_shows(question) {
                return Err(UNAVAILABLE.into());
            }
            if !self.final_action() {
                return Err(UNAVAILABLE.into());
            }
            on_send();
            return submit.Invoke().map_err(|_| "Codex 未接受原题提交。".into());
        }
        Err("原题的发送按钮尚未启用，请在 Codex 核对。".into())
    }
}

fn ready(check: impl Fn() -> bool) -> bool {
    (0..12).any(|i| {
        if i > 0 {
            thread::sleep(Duration::from_millis(50));
        }
        check()
    })
}

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Phase {
    Review,
    Fill,
    Confirm,
    Single,
}
