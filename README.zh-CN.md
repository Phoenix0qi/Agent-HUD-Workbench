# 会话工作台使用说明

[下载中心](https://phoenix0qi.github.io/Agent-HUD-Workbench/#get) · [打开在线图解](https://phoenix0qi.github.io/Agent-HUD-Workbench/Guide.html) · [下载离线手册](https://github.com/Phoenix0qi/Agent-HUD-Workbench/releases/download/v0.6.14%2B54/Agent-HUD-Workbench-Guide-0.6.14.54.zip) · [问题反馈](https://github.com/Phoenix0qi/Agent-HUD-Workbench/issues)

这份说明适用于 Windows x64 社区版 **0.6.14+54**。如果只想看看能做什么，先试试[网页里的两道追问](https://phoenix0qi.github.io/Agent-HUD-Workbench/#try)，不需要安装或登录。

## 安装前

1. 在平时使用的 AI 客户端里打开一个项目。工作台只显示能从本机识别到的会话，不提供模型、账户和额度。
2. [从同一发布页下载](https://github.com/Phoenix0qi/Agent-HUD-Workbench/releases/tag/v0.6.14%2B54)程序及 `SHA256SUMS.txt`。先选一种安装方式。安装包 ZIP 解压后仍需安装。便携 ZIP 解压后运行 `Agent HUD.exe`，保留整个目录。
3. 在下载目录打开 PowerShell，执行下面的命令。使用其他包时替换文件名。两处结果必须一致。清单只能用来核对文件内容，这一版工作台的程序未签名。

```powershell
Get-FileHash -Algorithm SHA256 '.\Agent-HUD-Workbench-0.6.14.54-x64-setup.exe'
Select-String -LiteralPath '.\SHA256SUMS.txt' -SimpleMatch 'Agent-HUD-Workbench-0.6.14.54-x64-setup.exe'
```

4. 保存未发送的草稿并退出已运行的 HUD。安装版写入当前用户的 `%LOCALAPPDATA%\Agent HUD`，备份该位置需要替换的程序和入口。单文件便携版也会写运行缓存和设置。如果缺少 WebView2，请使用 [Microsoft 的 WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。
5. 在屏幕边缘找到图标条，移入鼠标展开。若没有看到，检查系统托盘、当前屏幕和客户端来源开关。

## 从一条会话开始

- **读消息**　在左侧搜索、展开项目，点会话查看正文。窄屏会改变排列方式。需要一边读、一边看其他窗口时，锁定浮窗。
- **写消息**　在普通聊天框按 Enter 换行，按 Ctrl + Enter 发送。切走再回来，同一会话的草稿会保留。退出前请另存重要草稿。
- **区分进度**　「已排队」表示还在等待客户端接收。「送达未确认」表示可能已经交给了客户端。先检查原会话，避免重复提交。
- **处理多个项目**　可分别置顶项目、项目内会话或全局会话。先看等待处理和新回复，再回到普通列表。在总控制台可选择目标会话，把现有回复整理成接力草稿，核对后再发。

![浮窗内同时查看列表和会话](docs/media/sessions.png)

## AI 追问时怎么回答

**单独一道文字题**　点「输入回答」写字。输入有效文字后才能点「核对并发送」。有选项也可以填写「其他回答」。输入法确认候选词不触发提交。

![只有输入框时也能核对并发送](docs/media/text-only.png)

**同一组有多道题**　「1 / 2」是当前页，「已答 1/2」是完成数。可以先点「下一题」再回来填，已选的选项和文字留在各自页面。点「已答」可跳到第一道空题。填完后可从任一页点一次「核对并发送」。

[![先写一句话，再翻到下一题](docs/media/multiple.png)](https://phoenix0qi.github.io/Agent-HUD-Workbench/Guide.html#batch)

| 看到什么 | 可以怎么做 |
| --- | --- |
| 正在后台核对 | 还没提交，可以取消。当前主机的主动预检最多等待 2.2 秒，核对成功便继续 |
| 发送中 | 正在逐题检查、填写、提交或等回执。暂时别手动修改同一份表单 |
| 未发送，草稿已保留 | 确认 Codex 停在原会话、原题仍在，检查有无同名题或其他草稿，再从浮窗尝试 |
| 送达未确认 | 先看原窗口的回答记录。请求提交后最多再等待 8 秒回执，不会自动重发 |
| 只有复制草稿 | 检查版本、原题是否齐全、是否已提交过。遇到冲突或无法确认目标时，回原窗口核实 |

普通聊天和题卡各有投递入口。浮窗不会把题卡答案转发到当前编辑的普通聊天框。原窗口被遮挡时，Windows 仍可能读到表单。切换聊天、最小化、关闭原窗口或更换客户端版本后，表单可能暂时不可用。多选、权限审批等未支持的请求请按原客户端提示处理。

[看逐步操作和两段短视频](https://phoenix0qi.github.io/Agent-HUD-Workbench/Guide.html#answer) · [了解双端追问](https://phoenix0qi.github.io/Agent-HUD-Workbench/Guide.html#privacy)

## 读过的回复和子会话

**同步已读**　客户端给出能匹配该轮回复的已读记录后，工作台会收起自动提醒。在浮窗里手动标为未读的会话会保留。同步是单向的。工作台不会修改原客户端的已读数据库。

**查看父子关系**　点「几个子会话」旁边的箭头，逐层展开。点子会话读过程，点上一级标题返回。每层按需加载，每页最多 16 条。子会话只读，继续补充要求请回到主会话。没有明确父子关系的记录不按标题猜测。

![子会话保持只读，能回到父会话](docs/media/branches.png)

## 文件和回复并排看

1. 点浮窗底部的浏览器总控制台入口。也可在桌面会话页依次点「浏览器」「本机总控制台」「打开浏览器」。本机使用不需要开启局域网共享。
2. 选一条会话，点助手回复下的文件名。也可点「预览」「选择文件」，或直接拖入文件。遇到链接无效或项目目录不明时，手动选文件即可。
3. 在「预览」和「源码」间切换，或把图片切到原始大小。想看宽表可选「宽屏」。按 Esc 退出相应的预览视图。

文档支持 UTF-8 的 Markdown、TXT、HTML，最大 1 MiB。图片支持 PNG、JPEG、GIF、WebP，最大 6 MiB。HTML 采用静态展示。局域网访问不提供主机文件读取功能。详见[文件边界](docs/SECURITY.md)。

## 升级与回退

更新前，保存草稿、重要的设置和旧版安装包。确认新旧版本后再切换。更新后若要退回旧的工作台版本，退出 HUD，再运行你保留的旧版安装程序。卸载时，安装器会尝试恢复之前备份的原版程序和入口。便携版先退出，再换整套目录。请勿混用不同版本的主程序、引擎和 MCP。

如果问题可以重现，请只提供版本、屏幕缩放、题型、原窗口状态及已遮挡个人信息的截图。不要公开会话记录、令牌、完整日志或真实的项目路径。

[返回项目首页](README.md)　·　[全部验证记录](docs/TESTING.md)　·　[网站部署步骤](docs/DEPLOY.md)
