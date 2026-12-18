use super::{Question, Result, UNAVAILABLE};
use windows::core::Result as WinResult;
use windows::Win32::System::Variant::VARIANT;
use windows::Win32::UI::Accessibility::*;

const SEND: &[&str] = &[
    "Send",
    "发送",
    "傳送",
    "送出",
    "Send answers",
    "发送答案",
    "傳送答案",
];
const SKIP: &[&str] = &["Skip", "跳过", "跳過"];
const DISMISS: &[&str] = &["Dismiss", "关闭", "忽略", "關閉", "略過"];
const DICTATE: &[&str] = &["Dictate", "听写", "聽寫", "语音输入", "語音輸入"];
// Optional question feedback buttons sit next to the title. They are never
// navigation or submission targets. Unknown actions still reject the form.
const FEEDBACK: &[&str] = &[
    "Rate question",
    "Good question",
    "Bad question",
    "Undo feedback",
    "评价问题",
    "好问题",
    "问题不佳",
    "撤销反馈",
    "為問題評分",
    "好問題",
    "問得不好",
    "撤回回饋",
    "取消意見回饋",
];
const PREV: &[&str] = &["Previous question", "上一题", "上一題"];
const NEXT: &[&str] = &["Next question", "下一题", "下一題"];
const ADVANCE: &[&str] = &["Next", "下一步"];

pub(super) struct Card {
    pub(super) send: IUIAutomationElement,
    pub(super) edit: IUIAutomationElement,
    pub(super) options: Vec<IUIAutomationElement>,
    pub(super) root: IUIAutomationElement,
    pub(super) index: usize,
    title: IUIAutomationElement,
    counter: Option<IUIAutomationElement>,
    previous: Option<IUIAutomationElement>,
    next: Option<IUIAutomationElement>,
}

pub(super) unsafe fn matches(
    ui: &IUIAutomation,
    window: &IUIAutomationElement,
    questions: &[Question<'_>],
) -> WinResult<Vec<Card>> {
    let title =
        |q: &Question<'_>| ui.CreatePropertyCondition(UIA_NamePropertyId, &VARIANT::from(q.title));
    let mut condition = title(&questions[0])?;
    for q in &questions[1..] {
        condition = ui.CreateOrCondition(&condition, &title(q)?)?;
    }
    let titles = window.FindAll(TreeScope_Descendants, &condition)?;
    let walker = ui.RawViewWalker()?;
    let mut found = Vec::new();
    let n = titles.Length()?;
    if n > 12 {
        return Ok(found);
    }
    for i in 0..n {
        let mut node = titles.GetElement(i)?;
        if node.CurrentControlType()? != UIA_TextControlTypeId
            || node.CurrentIsOffscreen()?.as_bool()
        {
            continue;
        }
        let text = node.CurrentName()?.to_string();
        let Some(q) = questions.iter().find(|q| q.title == text) else {
            continue;
        };
        // Stop before a larger container could include an ordinary composer.
        for _ in 0..9 {
            let Ok(parent) = walker.GetParentElement(&node) else {
                break;
            };
            node = parent;
            let members = node.FindAll(TreeScope_Descendants, &ui.CreateTrueCondition()?)?;
            if members.Length()? > 64 {
                break;
            }
            if let Some(card) = assemble(&node, &members, q)? {
                found.push(card);
                break;
            }
        }
    }
    Ok(found)
}

pub(super) unsafe fn page(
    ui: &IUIAutomation,
    root: &IUIAutomationElement,
    q: &Question<'_>,
) -> WinResult<Option<Card>> {
    let members = root.FindAll(TreeScope_Descendants, &ui.CreateTrueCondition()?)?;
    if members.Length()? > 64 {
        return Ok(None);
    }
    assemble(root, &members, q)
}

pub(super) unsafe fn replaced_page(
    ui: &IUIAutomation,
    parent: &IUIAutomationElement,
    q: &Question<'_>,
) -> Option<Card> {
    let kind = parent.CurrentControlType().ok()?;
    if kind == UIA_DocumentControlTypeId || kind == UIA_WindowControlTypeId {
        return None;
    }
    let mut forms = matches(ui, parent, std::slice::from_ref(q)).ok()?;
    if forms.len() == 1 {
        forms.pop()
    } else {
        None
    }
}

fn position(text: &str, q: &Question<'_>) -> bool {
    let n = q.index + 1;
    let len = q.total;
    text == format!("第 {n} 题，共 {len} 题")
        || text == format!("第 {n} 題，共 {len} 題")
        || text == format!("Question {n} of {len}")
        || text == format!("{n} of {len}")
}

unsafe fn assemble(
    root: &IUIAutomationElement,
    members: &IUIAutomationElementArray,
    q: &Question<'_>,
) -> WinResult<Option<Card>> {
    let (mut edits, mut send, mut options) = (Vec::new(), Vec::new(), Vec::new());
    let mut labels = Vec::new();
    let (mut skip, mut dismiss) = (0, 0);
    let (mut prev, mut next, mut count, mut title) =
        (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let group = q.total > 1;
    for i in 0..members.Length()? {
        let el = members.GetElement(i)?;
        let kind = el.CurrentControlType()?;
        if kind == UIA_EditControlTypeId {
            edits.push(el);
        } else if kind == UIA_RadioButtonControlTypeId {
            labels.push(el.CurrentName()?.to_string());
            options.push(el);
        } else if kind == UIA_TextControlTypeId {
            let name = el.CurrentName()?.to_string();
            if name == q.title {
                title.push(el);
            } else if group && position(&name, q) {
                count.push(el);
            }
        } else if kind == UIA_ButtonControlTypeId {
            let name = el.CurrentName()?.to_string();
            let name = name.as_str();
            if SEND.contains(&name) || (group && !q.last() && ADVANCE.contains(&name)) {
                send.push(el);
            } else if SKIP.contains(&name) {
                skip += 1;
            } else if DISMISS.contains(&name) {
                dismiss += 1;
            } else if group && PREV.contains(&name) {
                prev.push(el);
            } else if group && NEXT.contains(&name) {
                next.push(el);
            } else if !DICTATE.contains(&name) && !FEEDBACK.contains(&name) {
                return Ok(None);
            }
        } else if kind == UIA_CheckBoxControlTypeId || kind == UIA_ComboBoxControlTypeId {
            return Ok(None);
        }
    }
    if labels != q.labels
        || skip != 1
        || dismiss != 1
        || title.len() != 1
        || edits.len() != 1
        || send.len() != 1
        || (group && (count.len() != 1 || prev.len() != 1 || next.len() != 1))
    {
        return Ok(None);
    }
    let edit = edits.remove(0);
    let send = send.remove(0);
    if edit.CurrentIsOffscreen()?.as_bool()
        || send.CurrentIsOffscreen()?.as_bool()
        || edit
            .GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
            .is_err()
        || send
            .GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId)
            .is_err()
    {
        return Ok(None);
    }
    let card = Card {
        send,
        edit,
        options,
        root: root.clone(),
        index: q.index,
        title: title.remove(0),
        counter: count.pop(),
        previous: prev.pop(),
        next: next.pop(),
    };
    Ok(card.still_shows(q).then_some(card))
}

impl Card {
    pub(super) unsafe fn same_form(&self, ui: &IUIAutomation, other: &Self) -> bool {
        ui.CompareElements(&self.send, &other.send)
            .is_ok_and(|same| same.as_bool())
            && ui
                .CompareElements(&self.edit, &other.edit)
                .is_ok_and(|same| same.as_bool())
    }

    pub(super) unsafe fn still_shows(&self, q: &Question<'_>) -> bool {
        self.index == q.index
            && self.title.CurrentName().is_ok_and(|s| s == q.title)
            && self.title.CurrentIsOffscreen().is_ok_and(|b| !b.as_bool())
            && (q.total == 1
                || self
                    .counter
                    .as_ref()
                    .is_some_and(|c| c.CurrentName().is_ok_and(|s| position(&s.to_string(), q))))
            && self.options.len() == q.labels.len()
            && self
                .options
                .iter()
                .zip(&q.labels)
                .all(|(radio, label)| radio.CurrentName().is_ok_and(|name| name == *label))
    }
    pub(super) unsafe fn final_action(&self) -> bool {
        self.send
            .CurrentName()
            .is_ok_and(|s| SEND.contains(&s.to_string().as_str()))
    }
    pub(super) unsafe fn turn_page(&self, q: &Question<'_>, forward: bool) -> Result<()> {
        let (button, expected) = if forward {
            (&self.next, NEXT)
        } else {
            (&self.previous, PREV)
        };
        let button = button.as_ref().ok_or(UNAVAILABLE)?;
        if !self.still_shows(q)
            || button
                .CurrentIsOffscreen()
                .map_err(|_| UNAVAILABLE)?
                .as_bool()
            || !button
                .CurrentIsEnabled()
                .map_err(|_| UNAVAILABLE)?
                .as_bool()
            || !expected.contains(
                &button
                    .CurrentName()
                    .map_err(|_| UNAVAILABLE)?
                    .to_string()
                    .as_str(),
            )
        {
            return Err(UNAVAILABLE.into());
        }
        let go: IUIAutomationInvokePattern = button
            .GetCurrentPatternAs(UIA_InvokePatternId)
            .map_err(|_| UNAVAILABLE)?;
        go.Invoke()
            .map_err(|_| "原题未能翻页，未发送。请检查原窗口。".into())
    }
}
