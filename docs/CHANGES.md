# 会话工作台 0.6.14+58 与官方 Agent HUD v0.7.11 对照

[项目首页](../README.md) · [操作手册](../README.zh-CN.md) · [实际操作图解](https://phoenix0qi.github.io/Agent-HUD-Workbench/Guide.html) · [验证记录](TESTING.md) · [官方发布说明](https://github.com/jazzenchen/agent-hud-open/releases/tag/v0.7.11)

对照日期为 2026 年 12 月 18 日。官方版指 jazzenchen 发布的 [Agent HUD v0.7.11](https://github.com/jazzenchen/agent-hud-open/tree/v0.7.11)。会话工作台由 Phoenix0qi 独立维护，从[上游 v0.6.14](https://github.com/jazzenchen/agent-hud-open/tree/a9b59e7ce49d2cb1f0767df9ddfbc33f48ff6e8b) 分出，`+58` 是本分支的 Windows x64 构建号。两边的版本号各自递增。

想在 Windows 浮窗里边看项目边回复、核对 Codex 侧栏蓝点，优先看**会话工作台**。需要跨平台安装、官方移动端配套，或在网页里归档、恢复和接管会话，可以先看[官方中文说明](https://github.com/jazzenchen/agent-hud-open/blob/v0.7.11/README.zh-CN.md)。下文对官方版的描述依据该版本的发布说明和源码，未在各平台逐项实测。

## 两边都能做什么

两版都能在屏幕边缘查看会话、运行状态和用量，处理受支持的审批请求与提问，也都提供浏览器工作台。具体可用操作取决于客户端及其连接方式。

**在原客户端读过回复后，自动提醒可以收起。** 这项能力已进入[官方 v0.7.11](https://github.com/jazzenchen/agent-hud-open/releases/tag/v0.7.11#messages-in-the-hud)。官方还将同一会话的回复提醒合并，只显示最新一条。两版都可以依据 [Codex 的回执](https://github.com/jazzenchen/agent-hud-open/blob/v0.7.11/src/crates/agents/src/codex/read_receipts.rs)、Antigravity 的查看时间或 Claude 桌面标签页的聚焦时间判断[用户是否看过该轮回复](https://github.com/jazzenchen/agent-hud-open/blob/v0.7.11/src/crates/core/src/reply_seen.rs)。工作台还支持从浮窗向本机 Codex 提交阅读标记。

## 主要差异

| 使用场景 | 官方 v0.7.11 | 工作台 0.6.14+58 |
| --- | --- | --- |
| 在桌面管理会话 | [悬停面板](https://github.com/jazzenchen/agent-hud-open/blob/v0.7.11/src/packages/hud/src/panel/SessionsSection.tsx)列出会话，网页可按项目浏览和回复 | [浮窗分栏](../src/packages/hud/src/panel/InlineSessionChat.tsx)同时保留项目列表和聊天，项目、项目内会话及全局会话可分别置顶 |
| 回答追问 | [题卡](https://github.com/jazzenchen/agent-hud-open/blob/v0.7.11/src/packages/hud/src/permissions/PermissionQuestionCard.tsx)可保留各题选择和补充文字，合并提交答案 | 多题可翻页核对。在 Windows 上遇到需要回到 Codex 原表单的追问，可选择「打开原题并发送」 |
| 运行中补充要求 | [Codex 消息](https://github.com/jazzenchen/agent-hud-open/blob/v0.7.11/src/crates/platform/src/delivery/codex/mod.rs)通常进入队列，等当前轮结束。[Claude Code 的立即追加](https://github.com/jazzenchen/agent-hud-open/releases/tag/v0.7.9#steer-claude-code)需要相应版本和插件 | 能核实 Codex 桌面端正在处理目标回合时，可尝试[直接追加](../src/crates/platform/src/delivery/codex/desktop.rs)。仅支持排队时按队列处理，已排队的消息可能要等原客户端打开会话 |
| 查看子任务和文件 | [网页历史与 HTML 预览](https://github.com/jazzenchen/agent-hud-open/releases/tag/v0.7.9#web-remote-every-session-youve-had)支持父子会话和隔离运行的 HTML 页面 | 浮窗和浏览器可逐级展开子会话。总控制台可并排查看 HTML、Markdown、文本和常见图片。[本机预览](SECURITY.md)禁用脚本、表单和外部资源，动态报表可能显示不全 |
| 归档和接管 | 官方提供[归档与恢复](https://github.com/jazzenchen/agent-hud-open/releases/tag/v0.7.9#archive-and-restore-sessions)及[接管与交还](https://github.com/jazzenchen/agent-hud-open/releases/tag/v0.7.10)。[Windows 接管](https://github.com/jazzenchen/agent-hud-open/releases/tag/v0.7.11#known-issues)限于其他程序没有打开的会话 | 可搜索历史、筛选、置顶和跨会话接力。接力把内容整理成草稿，核对后发给目标会话。工作台未整体移植官方的归档、接管和多币种费用体系 |

官方这次还支持[分别设置图标条与展开面板的外观](https://github.com/jazzenchen/agent-hud-open/releases/tag/v0.7.11#a-look-of-their-own-for-the-hud-and-the-panel)，修复了 [Windows 多屏缩放裁切和显卡重置后的黑窗](https://github.com/jazzenchen/agent-hud-open/releases/tag/v0.7.11#windows)。如这些是主要需求，请按官方发布说明选版。工作台只移植了部分上游改动。官方提供 Mac、Windows 及 Linux 预览版，iPhone 和 Apple Watch 的部分功能需订阅，[各平台的支持范围](https://github.com/jazzenchen/agent-hud-open/blob/v0.7.11/docs/platforms.md)和[移动端条件](https://github.com/jazzenchen/agent-hud-open/blob/v0.7.11/README.zh-CN.md#agent-hud-remote)需分别核对。

## 工作台 +58 怎么用

### 项目分组更紧凑

项目标题与下方会话共用一块底色和边框，组间保留空隙。会话行的上下间距缩小，选择「宽松」时保留较大的行距。父会话旁的分支图标和数字表示直接子任务数量，点开后才显示子列表。子会话只读，继续写消息时回到父会话。

[分组样式](../src/packages/hud/src/scene/project-groups.css) · [会话分组](../src/packages/hud/src/panel/SessionsSection.tsx) · [子会话展开](../src/packages/hud/src/panel/SessionTree.tsx)

### Codex 已读和未读如何同步

1. **看蓝点。** 工作台读取 Codex 桌面端保存的本机侧栏状态，核对已索引的主会话，包括超过 24 小时的历史。子代理、命令行会话和其他主机不纳入这份侧栏名单。账号或本地主机不明确、数据缺失或损坏时，沿用已有的回执和浮窗记录。
2. **标记一条。** 点信封或右键切换已读、未读。点未读会话的标题查看回复，也会提交已读请求。工作台只读查询数据库，在后台核对会话及回执版本，通过 Codex 自身接口提交。更新标记不会打开 Codex 窗口、切换原客户端的会话或发送聊天消息。
3. **等待侧栏更新。** Codex 接受回执后，已经打开的侧栏可能仍显示原状态。此时浮窗保留对应的蓝点状态，信封位置显示时钟，悬停可见「等待 Codex 刷新」。两边在工作台读到更新后的侧栏状态时对齐。若看到「未能同步到 Codex」，请先在原会话核对最新回复。
4. **一次处理整个项目。** 点项目旁的信封或右键选「本项目全部标为已读」。在 6 秒内点「撤销」可取消本次操作。对可核实的 Codex 桌面会话，撤销期结束后才逐条提交。缺少回执版本、期间收到新回复或状态发生冲突的会话会跳过，可逐条核对后处理。其他来源的本地标记只在工作台内生效。

**Codex 侧栏可能延迟刷新。** 底层回执已是未读、侧栏却显示已读时，手动重新标未读可能把未读起点移到会话开头。Codex 的接口只接受「已读」或「未读」，无法指定某一轮作为起点。

[侧栏读取](../src/crates/agents/src/codex/read_receipts.rs) · [浮窗显示](../src/packages/hud/src/panel/desktop-reads.ts) · [单条回执](../src/crates/platform/src/delivery/codex/read_state.rs) · [项目批量处理](../src/packages/hud/src/panel/project-read.ts)

## 从 +54 到 +57

- **+57**　查看单条未读会话时也提交已读。如果 Codex 没有这条会话的回执，或回执已读但仍显示蓝点，主动标已读会请求生成新版本。
- **+56**　从浮窗手动标记单条 Codex 会话已读或未读，收到确认后记录对应的回执版本，防止较早的快照冲掉刚做的标记。
- **+55**　原题仍在 Codex 中显示时可以后台核对。切到其他会话后，选[「打开原题并发送」](../src/packages/hud/src/permissions/locate-question.ts)会回到原会话，核对通过后再提交。只想查看时选「回到原窗口」。提示送达未确认时请先检查原会话。
- **+54**　支持[多题翻页与草稿](../src/packages/hud/src/permissions/PermissionQuestionCard.tsx)、[原题核对](../src/crates/platform/src/hooks/workbench_submit/check.rs)、[原窗口已读联动](../src/crates/core/src/reply_seen.rs)、[父子会话树](../src/crates/core/src/sessions/list/tree.rs)及[文件并排预览](../src/crates/host/src/web_desk/preview.rs)。

<details>
<summary>展开查看 +54 的追问、分支和预览细节</summary>

### 追问能翻页，答案一起核对

- 以会话、当前回合、原始提问调用和题号识别同一组问题。纯文字题可以直接填写。整组只显示一张卡，「上一题」「下一题」随时可用，点「已答」定位尚未填写的题。
- 旧版会把一份共用发送键的表单拆为多张草稿卡。现在只有同一次调用中的题目齐全、题号稳定、每题都回答时，才允许从窗口通道提交整组。原客户端提供独立原生请求通道时，依旧使用它的请求和回执。
- 可见题卡和负责计算窗口高度的副本使用同一页。长列表滚动时保留操作区。另一屏收起同一张题卡，不再把当前正在编辑的内容过滤成「等你回答 0」。
- +53 可能被动等待下一轮窗口扫描，最多等 12 秒。+54 在需要时立即核对目标，主动预检界面最多等 2.2 秒。核对可取消，失败保留输入。取消后迟到的检查不会提交答案。
- 长记录以 SHA-256 比对当前回合中最早待答问题之前的内容，匹配后重新解析原问题、受理记录及后续事件。提交前再次检查表单和已填值，只有最后一步触发一次发送。已请求提交后另等最多 8 秒匹配回执，回执不明时不自动重发。

[题卡逻辑](../src/packages/hud/src/permissions/PermissionQuestionCard.tsx) · [题组还原](../src/crates/core/src/codex_questions/forms.rs) · [题卡核对](../src/crates/platform/src/hooks/workbench_submit/check.rs) · [Windows 表单处理](../src/crates/platform/src/hooks/workbench_question_input.rs)

### 已读、分支和预览

- 当时工作台只读查询 Codex 本机已读记录，Antigravity 查看批注时间，Claude Desktop 使用能唯一对应会话的聚焦时间。缺表、数据不明确或客户端记录落后时保留原状态。[已读处理](../src/crates/core/src/reply_seen.rs)
- 按同一来源的明确父子关系，在主列表分页前归组。每页读取最多 16 个直接子项，限制递归深度，避免循环和重复计数。[分支索引](../src/crates/core/src/sessions/list/tree.rs)
- 本机控制台重新核验助手回复中的文件链接与项目范围。窄屏改为单独查看。预览区限制大小和类型，禁用主动内容。[预览入口](../src/crates/host/src/web_desk/preview.rs) · [安全边界](SECURITY.md)

</details>

## 来源与许可

本项目由 Phoenix0qi 独立维护，与上游项目及各 AI 客户端厂商无隶属关系。已读回执读取与相关测试改编自上游贡献者的提交 [6dea70b6](https://github.com/jazzenchen/agent-hud-open/commit/6dea70b6)、[4b0a1a29](https://github.com/jazzenchen/agent-hud-open/commit/4b0a1a29)、[537e810f](https://github.com/jazzenchen/agent-hud-open/commit/537e810f) 和 [b851d69e](https://github.com/jazzenchen/agent-hud-open/commit/b851d69e)。代码按 [Apache-2.0](../LICENSE) 分发，请保留 [NOTICE](../NOTICE) 与[第三方许可和素材说明](third-party.md)。
