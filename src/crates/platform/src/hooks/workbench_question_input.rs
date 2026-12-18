//! Answer an open Codex question through its own Windows accessibility
//! controls. The caller binds the card to a single still-live rollout question.
//! No keyboard events, clipboard changes, window activation or coordinates.
use serde_json::Value;
use windows::core::{Interface, BSTR};
use windows::Win32::System::Com::*;
use windows::Win32::UI::Accessibility::*;

#[path = "workbench_question_input/windows.rs"]
mod codex_windows;
#[path = "workbench_question_input/controls.rs"]
mod controls;

#[path = "workbench_question_input/action.rs"]
mod action;
use action::Phase;
const UNAVAILABLE: &str = "后台无法核对原题，未发送。请确认题目仍在等待回答，再从浮窗重试。";
const NO_WINDOW: &str = "未检测到可访问的 Codex 窗口。答案未发送，草稿已保留。";
const NO_FORM: &str = "Codex 未显示匹配的原题。未发送，草稿已保留。可点「打开原题并发送」。";
type Result<T> = std::result::Result<T, String>;

struct Question<'a> {
    key: &'a str,
    title: &'a str,
    labels: Vec<&'a str>,
    index: usize,
    total: usize,
}

impl<'a> Question<'a> {
    fn last(&self) -> bool {
        self.index + 1 == self.total
    }
    fn from_view(view: &'a Value) -> Option<Vec<Self>> {
        if view["kind"] != "question"
            || view["source"] != "codex"
            || view["toolName"] != "request_user_input_async"
        {
            return None;
        }
        let pages = view["questions"]
            .as_array()
            .filter(|pages| !pages.is_empty())?;
        let mut keys = std::collections::HashSet::new();
        let mut titles = std::collections::HashSet::new();
        pages
            .iter()
            .enumerate()
            .map(|(index, q)| {
                let key = q["answerKey"].as_str()?;
                if !keys.insert(key) || q["multiSelect"] == true {
                    return None;
                }
                let title = q["question"].as_str().filter(|s| !s.is_empty())?;
                let labels = q["options"]
                    .as_array()?
                    .iter()
                    .map(|o| o["label"].as_str())
                    .collect::<Option<Vec<_>>>()?;
                if !titles.insert(title) {
                    return None;
                }
                Some(Self {
                    key,
                    title,
                    labels,
                    index,
                    total: pages.len(),
                })
            })
            .collect()
    }
}

pub(super) fn available(view: &Value) -> bool {
    matches!(check(view, false), Ok(true))
}

// Only a just-opened session can still be loading. An ambiguous match
// is a hard failure, even if a later scan might see fewer windows.
pub(super) fn check(view: &Value, after_open: bool) -> Result<bool> {
    let question = Question::from_view(view).ok_or(UNAVAILABLE)?;
    match with_card(&question, |_, _| Ok(true)) {
        Err(reason)
            if after_open && matches!(reason.as_str(), NO_FORM | NO_WINDOW | UNAVAILABLE) =>
        {
            Ok(false)
        }
        result => result,
    }
}

pub(super) fn answer(
    view: &Value,
    decision: &Value,
    verify: &dyn Fn() -> bool,
    on_send: &mut dyn FnMut(),
) -> Result<()> {
    let questions = Question::from_view(view).ok_or(UNAVAILABLE)?;
    let choices = questions
        .iter()
        .map(|q| answer_choice(q, decision))
        .collect::<Result<Vec<_>>>()?;
    with_card(&questions, |ui, mut card| {
        if !verify() {
            return Err(UNAVAILABLE.into());
        }
        if questions.len() == 1 {
            return card.act(&questions[0], choices[0], Phase::Single, verify, on_send);
        }
        // Walk only the numbered navigation controls. Never use Skip or Next
        // (the latter may turn into Send). Check every page before editing,
        // then reread each saved value before the one final invocation.
        let last = questions.len() - 1;
        for (phase, end) in [
            (Phase::Review, 0),
            (Phase::Review, last),
            (Phase::Fill, 0),
            (Phase::Confirm, last),
        ] {
            loop {
                let i = card.index;
                let q = &questions[i];
                if !verify() {
                    return Err(UNAVAILABLE.into());
                }
                card.act(q, choices[i], phase, verify, on_send)?;
                if i == end {
                    break;
                }
                let forward = i < end;
                let next = if forward { i + 1 } else { i - 1 };
                let root = card.root.clone();
                let parent = unsafe {
                    ui.RawViewWalker()
                        .and_then(|w| w.GetParentElement(&root))
                        .ok()
                };
                unsafe { card.turn_page(q, forward)? };
                let mut arrived = None;
                for pause in [12, 22, 42, 80, 140] {
                    std::thread::sleep(std::time::Duration::from_millis(pause));
                    arrived = unsafe { controls::page(ui, &root, &questions[next]) }
                        .ok()
                        .flatten();
                    // Some clients recreate the page container. Only look
                    // inside its original, still-live parent, never a new window.
                    if arrived.is_none() && matches!(pause, 22 | 80) {
                        if let Some(scope) = &parent {
                            arrived =
                                unsafe { controls::replaced_page(ui, scope, &questions[next]) };
                        }
                    }
                    if arrived.is_some() {
                        break;
                    }
                }
                card = arrived
                    .ok_or("原窗口的题号、题目或选项与浮窗不一致，未发送。答案仍在浮窗。")?;
            }
        }
        Ok(())
    })
}

fn answer_choice<'a>(q: &Question<'_>, decision: &'a Value) -> Result<Choice<'a>> {
    if decision["kind"] != "answer" {
        return Err(UNAVAILABLE.into());
    }
    let answers = decision["answers"].as_object().ok_or(UNAVAILABLE)?;
    let value = answers.get(q.key);
    let action = match value {
        Some(v) if answers.len() == q.total => {
            let selected = v["selected"].as_array().ok_or(UNAVAILABLE)?;
            match (v["custom"].as_str(), selected.as_slice()) {
                (Some(text), []) if !text.trim().is_empty() => Choice::Text(text),
                (None, [label]) => Choice::Radio(
                    q.labels
                        .iter()
                        .position(|s| Some(*s) == label.as_str())
                        .ok_or(UNAVAILABLE)?,
                ),
                _ => return Err(UNAVAILABLE.into()),
            }
        }
        _ => return Err(UNAVAILABLE.into()),
    };
    Ok(action)
}

#[derive(Clone, Copy)]
enum Choice<'a> {
    Radio(usize),
    Text(&'a str),
}

struct Apartment;
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe {
            CoUninitialize();
        }
    }
}

fn with_background_automation<T>(work: impl FnOnce(&IUIAutomation2) -> Result<T>) -> Result<T> {
    // Called on an observer or a blocking worker, never the host's STA UI thread.
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(|_| UNAVAILABLE)?;
        let _apartment = Apartment;
        let ui: IUIAutomation2 = CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER)
            .map_err(|_| UNAVAILABLE)?;
        // UIA normally focuses a control before Invoke or SetValue. This
        // client is only for HUD replies. Refuse to act if we cannot keep
        // the original form in the background.
        ui.SetAutoSetFocus(false).map_err(|_| UNAVAILABLE)?;
        if ui.AutoSetFocus().map_err(|_| UNAVAILABLE)?.as_bool() {
            return Err(UNAVAILABLE.into());
        }
        ui.SetConnectionTimeout(750).map_err(|_| UNAVAILABLE)?;
        ui.SetTransactionTimeout(1600).map_err(|_| UNAVAILABLE)?;
        work(&ui)
    }
}

fn with_card<T>(
    q: &[Question<'_>],
    use_card: impl FnOnce(&IUIAutomation, controls::Card) -> Result<T>,
) -> Result<T> {
    with_background_automation(|ui| unsafe {
        let ui: IUIAutomation = ui.cast().map_err(|_| UNAVAILABLE)?;
        let mut cards = Vec::new();
        let windows = codex_windows::windows();
        if windows.is_empty() {
            return Err(NO_WINDOW.into());
        }
        for hwnd in windows {
            if let Ok(window) = ui.ElementFromHandle(hwnd) {
                for card in controls::matches(&ui, &window, q).map_err(|_| UNAVAILABLE)? {
                    // Several exposed title nodes can lead to the same form.
                    // Two distinct submit controls must still block delivery.
                    if !cards
                        .iter()
                        .any(|known: &controls::Card| known.same_form(&ui, &card))
                    {
                        cards.push(card);
                    }
                }
            }
        }
        if cards.is_empty() {
            return Err(NO_FORM.into());
        }
        if cards.len() != 1 {
            return Err("发现多个相同的原题，未发送。请到对应会话中确认。".into());
        }
        use_card(&ui, cards.remove(0))
    })
}

#[test]
fn hud_controls_never_request_keyboard_focus() {
    // Exercise the actual Windows client, without looking up any windows.
    with_background_automation(|client| {
        assert!(!unsafe { client.AutoSetFocus() }.unwrap().as_bool());
        Ok(())
    })
    .unwrap();
}
