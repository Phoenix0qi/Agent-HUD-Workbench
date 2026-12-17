# Agent HUD 会话工作台

**边工作，边接住 AI 的下一句话。** 在 Windows 桌面边缘看各个项目的进度。要补充要求、回答追问或查看结果时，展开浮窗就能继续。

[产品主页](https://phoenix0qi.github.io/Agent-HUD-Workbench/)　·　[下载 0.6.14+54](https://github.com/Phoenix0qi/Agent-HUD-Workbench/releases/tag/v0.6.14%2B54)　·　[在线图文手册](https://phoenix0qi.github.io/Agent-HUD-Workbench/Guide.html)　·　[中文快速上手](README.zh-CN.md)　·　[与上游的区别](docs/CHANGES.md)

[![周末开放日，从一条追问到一份现场报告。点击播放 50 秒短片](docs/media/cover.jpg)](https://phoenix0qi.github.io/Agent-HUD-Workbench/#film)

**[看 50 秒短片](https://phoenix0qi.github.io/Agent-HUD-Workbench/#film)**　[下载 1080p / 60 fps 原片](https://github.com/Phoenix0qi/Agent-HUD-Workbench/releases/download/v0.6.14%2B54/Agent-HUD-Workbench-Film-1080p60.mp4)　[不安装，先练习答题](https://phoenix0qi.github.io/Agent-HUD-Workbench/#try)

## 选一个下载包

支持 Windows x64。已有 AI 客户端和会话就可以开始。工作台本身不附带模型、账号或额度。

| 我想做什么 | 选哪个 | 怎么打开 |
| --- | --- | --- |
| 日常使用，保留开始菜单入口 | [安装程序 EXE](https://github.com/Phoenix0qi/Agent-HUD-Workbench/releases/download/v0.6.14%2B54/Agent-HUD-Workbench-0.6.14.54-x64-setup.exe) · [同一安装程序的 ZIP](https://github.com/Phoenix0qi/Agent-HUD-Workbench/releases/download/v0.6.14%2B54/Agent-HUD-Workbench-0.6.14.54-x64-setup.zip) | 运行 `setup.exe` 结尾的文件 |
| 先试用一次 | [单文件便携版 EXE](https://github.com/Phoenix0qi/Agent-HUD-Workbench/releases/download/v0.6.14%2B54/Agent-HUD-Workbench-0.6.14.54-x64-portable.exe) | 直接运行，首次会解包到用户目录 |
| 自己保管整套程序 | [便携版 ZIP](https://github.com/Phoenix0qi/Agent-HUD-Workbench/releases/download/v0.6.14%2B54/Agent-HUD-Workbench-0.6.14.54-x64-portable.zip) | 整包解压，运行 `Agent HUD.exe`，保留同目录的两个辅助程序 |
| 离线看图解与演示 | [离线图文手册](https://github.com/Phoenix0qi/Agent-HUD-Workbench/releases/download/v0.6.14%2B54/Agent-HUD-Workbench-Guide-0.6.14.54.zip) | 解压后打开 `Guide.html` 或 `index.html` |
| 修改或自行构建 | [源码包](https://github.com/Phoenix0qi/Agent-HUD-Workbench/releases/download/v0.6.14%2B54/Agent-HUD-Workbench-Source-0.6.14.54.zip) · [构建与部署](docs/DEPLOY.md) | 按文档准备 Windows 编译环境 |

> 这批工作台程序没有代码签名。下载后请用 PowerShell 的 `Get-FileHash` 对照 [SHA-256 清单](https://github.com/Phoenix0qi/Agent-HUD-Workbench/releases/download/v0.6.14%2B54/SHA256SUMS.txt)。校验不符请停止运行。安装版使用当前用户的 `%LOCALAPPDATA%\Agent HUD`。升级前请先保存草稿，退出正在运行的 HUD。[安装和回退说明](README.zh-CN.md#安装前)

## 这次更新

### 追问有两道，答完一起发

有的题目只有输入框。直接写下答案，右下角就能点「核对并发送」。同一组有多道追问时，点「下一题」先看后面，再回来改。输入内容留在各自那一页。所有必答题都填好后，点一次就够了。

| 第一步，写一句提示 | 第二步，选好位置 |
| --- | --- |
| ![输入文字后仍可修改或翻页](docs/media/multiple.png) | ![两题都已填写，可以核对并发送](docs/media/multiple-ready.png) |

Codex 留在原会话、只是被别的窗口盖住时，工作台可以在后台核对支持的表单。需要主动预检时，界面最多等 **2.2 秒**。未匹配会保留输入。提交和回执需要另外计时，看到「送达未确认」请先检查原会话，避免重复操作。[查看答题方法和限制](https://phoenix0qi.github.io/Agent-HUD-Workbench/Guide.html#answer)

### 看过的结果，不再重复提醒

原客户端明确记录了这一轮已读，工作台便收起对应的自动提醒。手动标为未读、稍后再看以及没有可靠记录的内容会保留。[看演示](https://phoenix0qi.github.io/Agent-HUD-Workbench/Guide.html#seen)

### 主任务和分支放在一起看

展开一条主会话，逐层查看它派出的任务。点开子会话可以只读查看过程，再回到上一级。主列表的数量保持不变。

![浏览器中展开任务分支，保留主会话位置](docs/media/tree.png)

### 对着文件核对回复

在本机浏览器总控制台打开会话，点回复里的受支持文件链接，或把文件拖进预览区。左边读结论，右边对照报告、图片或源文本。HTML 只做静态预览。

![浏览器总控制台的对话与报告并排显示](docs/media/preview.png)

## 继续了解

- [中文操作说明](README.zh-CN.md) 覆盖会话、草稿、已读、追问、接力和故障处理。
- [版本变化与上游对照](docs/CHANGES.md) 列出本次移植范围和仍有差异的功能。
- [隐私和使用边界](docs/SECURITY.md) 说明本机访问、文件预览、局域网和投递行为。
- [测试与复查](docs/TESTING.md)　·　[构建和部署网页](docs/DEPLOY.md)　·　[短片制作说明](docs/FILM.md)　·　[反馈问题](https://github.com/Phoenix0qi/Agent-HUD-Workbench/issues)

## 来源与许可

这是由 [Phoenix0qi](https://github.com/Phoenix0qi) 独立维护的 Windows 社区分支，基于 [Agent HUD v0.6.14](https://github.com/jazzenchen/agent-hud-open/tree/a9b59e7ce49d2cb1f0767df9ddfbc33f48ff6e8b)。版本号中的 `+54` 表示本分支的构建编号。项目与上游作者及所支持的 AI 客户端厂商无隶属关系。

代码遵循 [Apache-2.0](LICENSE)。请保留 [NOTICE](NOTICE) 和 [第三方许可与素材说明](docs/third-party.md)。画面中的项目、对话和统计数字均为演示数据。
