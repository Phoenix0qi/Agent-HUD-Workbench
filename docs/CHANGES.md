# 0.6.14+54 版本变化与上游对照

[返回首页](../README.md) · [实际操作图解](https://phoenix0qi.github.io/Agent-HUD-Workbench/Guide.html) · [验证范围](TESTING.md)

**2026 年 12 月 18 日，Windows x64。** 本分支从 [上游 v0.6.14](https://github.com/jazzenchen/agent-hud-open/tree/a9b59e7ce49d2cb1f0767df9ddfbc33f48ff6e8b) 继续开发。下表以 [v0.7.10 正式版](https://github.com/jazzenchen/agent-hud-open/releases/tag/v0.7.10) 为主要对照，开发分支中参考的实现单独列出。两条版本线的数字不能直接比较新旧。

## 哪一版更适合你

想在写材料、开会或排日程的同时看进度，顺手在浮窗里补充要求，可以先试工作台。重点使用网页集中管理、跨平台安装、归档或会话接管时，建议先核对上游正式版的支持范围。

| 场景 | 上游参考 | 这个工作台 |
| --- | --- | --- |
| 读消息和补充要求 | [桌面会话列表](https://github.com/jazzenchen/agent-hud-open/blob/v0.7.10/src/packages/hud/src/panel/SessionsSection.tsx)和[网页工作台](https://github.com/jazzenchen/agent-hud-open/blob/v0.7.10/README.zh-CN.md) | 浮窗内分栏读写、项目和会话分别置顶，已有 Codex 会话可以后台回复 |
| 任务进行中临时补充 | [Codex 投递选择](https://github.com/jazzenchen/agent-hud-open/blob/v0.7.10/src/crates/platform/src/delivery/codex/mod.rs)及[支持立即追加的条件](https://github.com/jazzenchen/agent-hud-open/releases/tag/v0.7.10)取决于客户端 | 当前回合提供可用入口时可以尝试追加，也可排队。已排队、接收待同步和送达未确认分别显示 |
| 看过的结果重复提醒 | 参考开发提交 [4b0a1a29](https://github.com/jazzenchen/agent-hud-open/commit/4b0a1a29) 和 [537e810f](https://github.com/jazzenchen/agent-hud-open/commit/537e810f) | 识别客户端提供的已读证据，收起同一轮自动提醒，尊重手动未读及稍后再看 |
| 跟进子任务 | [v0.7.9 的网页分支](https://github.com/jazzenchen/agent-hud-open/releases/tag/v0.7.9) | 浮窗和浏览器都能逐层展开，子会话只读，逐级返回后继续写父会话 |
| 核对产出 | [v0.7.9 的 HTML 预览](https://github.com/jazzenchen/agent-hud-open/releases/tag/v0.7.9) | 浏览器总控制台提供 HTML、Markdown、纯文本和常见图片并排预览，项目文件读取限制在本机 |
| 找回历史与接管 | [归档和恢复](https://github.com/jazzenchen/agent-hud-open/releases/tag/v0.7.9)、[会话接管与排队说明](https://github.com/jazzenchen/agent-hud-open/releases/tag/v0.7.10) | 保留历史搜索、筛选、置顶和跨任务接力。没有整体移植上游的归档、接管和多币种费用体系 |

## 这次解决了什么

### 追问能翻页，答案一起核对

- 以会话、当前回合、原始提问调用和题号识别同一组问题。纯文字题可以直接填写。整组只显示一张卡，「上一题」「下一题」随时可用，点「已答」定位尚未填写的题。
- 旧版会把一份共用发送键的表单拆为多张草稿卡。现在只有同一次调用中的题目齐全、题号稳定、每题都回答时，才允许从窗口通道提交整组。原客户端提供独立原生请求通道时，依旧使用它的请求和回执。
- 可见题卡和负责计算窗口高度的副本使用同一页。长列表滚动时保留操作区。另一屏收起同一张题卡，不再把当前正在编辑的内容过滤成「等你回答 0」。
- +53 可能被动等待下一轮窗口扫描，最多等 12 秒。+54 在需要时立即核对目标，主动预检界面最多等 2.2 秒。核对可取消，失败保留输入。取消后迟到的检查不会提交答案。
- 长记录以 SHA-256 比对当前回合中最早待答问题之前的内容，匹配后重新解析原问题、受理记录及后续事件。提交前再次检查表单和已填值，只有最后一步触发一次发送。已请求提交后另等最多 8 秒匹配回执，回执不明时不自动重发。

[题卡逻辑](../src/packages/hud/src/permissions/PermissionQuestionCard.tsx) · [题组还原](../src/crates/core/src/codex_questions/forms.rs) · [题卡核对](../src/crates/platform/src/hooks/workbench_submit/check.rs) · [Windows 表单处理](../src/crates/platform/src/hooks/workbench_question_input.rs)

### 已读、分支和预览

- Codex 只读查询本机已读记录，Antigravity 查看批注时间，Claude Desktop 使用能唯一对应会话的聚焦时间。缺表、数据不明确或客户端记录落后时保留原状态。[已读处理](../src/crates/core/src/reply_seen.rs)
- 按同一来源的明确父子关系，在主列表分页前归组。每页读取最多 16 个直接子项，限制递归深度，避免循环和重复计数。[分支索引](../src/crates/core/src/sessions/list/tree.rs)
- 本机控制台重新核验助手回复中的文件链接与项目范围。窄屏改为单独查看。预览区限制大小和类型，禁用主动内容。[预览入口](../src/crates/host/src/web_desk/preview.rs) · [安全边界](SECURITY.md)

## 后续仍值得借鉴

1. **让排队原因可见。** 区分客户端尚未打开、正在处理上一个请求和等待用户确认。只对仍在本机等待的消息提供撤回。
2. **把归档与隐藏分开。** 优先提供本地隐藏、搜索、恢复，再考虑同步到明确支持归档的客户端。
3. **保护协作记录。** 参考[上游日志文件处理](https://github.com/jazzenchen/agent-hud-open/blob/v0.7.10/src/crates/messaging/src/journal_file.rs)，在临时读失败或文件损坏时保留原件，避免用空列表覆盖历史。

这里列的是后续方向。已发布功能及其边界以本页前两节和[操作手册](../README.zh-CN.md)为准。来源及改动归属见 [NOTICE](../NOTICE)。
