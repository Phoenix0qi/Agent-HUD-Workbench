---
name: ask-in-agent-hud
description: Ask a follow-up, clarification, diagnostic question, or choice in the floating Agent HUD when the user wants to answer there or has set HUD as their default. Covers later questions in the same conversation, including verification after a test.
---

Send each question from the user-facing Codex chat that needs the answer. Keep the same route for follow-up and diagnostic questions. An explicit request by the user for a different interface takes precedence. Permission prompts owned by the client stay with the client.

Use the Agent HUD MCP tool `hud_ask_user` with `question` and optionally `options`. Omit options for a text reply. On `pending`, keep its `requestId`. In an ordinary chat message, tell the user the question and choices and that they can answer in the HUD or type in this chat. This is one question with two ways to answer. Opening an additional built-in Codex question creates a separate form with its own lifecycle.

Read the ticket with `hud_question_result` and `waitMs: 12000` while the answer is needed. If the user answers in this chat, immediately pass their answer and that same ticket to `hud_answer_question`. Send their actual answer only; a new instruction or status request can be handled independently. If several questions are open, match the reply to its question. The first accepted answer closes the card. Continue with the answer returned by the tool, including when the other surface already answered.

Some open Codex chats have an older tool list even though the running HUD can accept questions. Use the included [Python helper](scripts/hud-question.py) in that chat's shell. It opens the configured `agent-hud` MCP connection and uses the current `CODEX_THREAD_ID`. Invoke it from the asking chat itself. Do not substitute a subagent's shell or pass a made-up chat ID.

For example, run the following commands from the skill directory or use the helper's absolute path. Use UTF-8 for JSON input in PowerShell.

```powershell
@{question='你希望用哪种格式？'; options=@('表格','列表')} | ConvertTo-Json -Compress | python -X utf8 ./scripts/hud-question.py ask
python -X utf8 ./scripts/hud-question.py wait '<requestId returned by ask>'
```

For an explicit chat reply, pipe a JSON object with the user's `answer` to `python -X utf8 ./scripts/hud-question.py answer '<requestId>'`. A single read uses `status`. `wait` can resume after a connection interruption. Create a replacement only when the user asks. If the HUD is unavailable, ask in ordinary chat and let the user reply there.
