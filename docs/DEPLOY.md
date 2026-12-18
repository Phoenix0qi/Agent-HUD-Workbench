# 构建 Windows 工作台与发布产品页

[用户下载](https://github.com/Phoenix0qi/Agent-HUD-Workbench/releases/latest) · [操作手册](Guide.html) · [测试与复查](TESTING.md)

使用现成安装包时，直接看[安装前](../README.zh-CN.md#安装前)。本页供开发和维护人员使用。

## 从源码生成安装版与便携版

在 Windows x64 的开发者 PowerShell 中操作。选择独立的短路径，例如 `D:\Build\Workbench`。把构建缓存和输出目录放在仓库外。以下版本为这次打包的实际环境。

| 组件 | 用途 |
| --- | --- |
| Visual Studio 的 C++ 桌面开发工具与 Windows SDK，Rust 1.100.1 的 x86_64-pc-windows-msvc 工具链 | Windows API、Tauri 主程序和引擎。安装 rustfmt、clippy |
| Node.js 26.14.0、pnpm 11.22.0、Bun 1.4.5 | 前端、工具校验和独立 MCP 程序。可用环境变量 `BUN_EXECUTABLE` 指定 bun.exe |
| PowerShell 7、NSIS 3.11、Edge WebView2 Runtime | 生成安装程序并运行界面。另备 Microsoft 签名的 [Evergreen Bootstrapper](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution)，打包脚本会校验签名 |

若用 Git，检出此版本后再装依赖。若使用发布附件里的源码 ZIP，完整解压并从包含 Cargo.toml 的目录开始。

```powershell
git clone --branch 'v0.6.14+58' --depth 1 https://github.com/Phoenix0qi/Agent-HUD-Workbench.git
Set-Location -LiteralPath .\Agent-HUD-Workbench
pnpm.cmd install --frozen-lockfile
pnpm.cmd run check
cargo test --workspace --locked
cargo clippy --workspace --tests --locked -- -D warnings
```

确认各命令成功，再按本机情况修改路径。输出目录必须全新，避免混入旧构建。正式发布时建议使用不包含个人姓名的源码、Cargo 缓存和编译目录，并对 Rust 路径使用 `--remap-path-prefix`。打包脚本会为主构建设置 `/PDBALTPATH:%_PDB%`。还需对最终产物做路径和敏感信息检查。

```powershell
$out = 'D:\Build\Workbench-58-out'
$nsis = 'C:\Program Files (x86)\NSIS\makensis.exe'
$webview = 'D:\Build\MicrosoftEdgeWebview2Setup.exe'
Get-AuthenticodeSignature -LiteralPath $webview | Format-List Status,SignerCertificate
& .\src\tooling\windows-workbench\Build-Release.ps1 -OutputDirectory $out -MakeNsis $nsis -WebViewBootstrapper $webview
Get-Content -LiteralPath (Join-Path $out 'release\SHA256SUMS.txt')
```

[构建脚本](../src/tooling/windows-workbench/Build-Release.ps1) 选择 `tauri.session-chat.conf.json`，生成主程序、引擎和 MCP。已有同版本且经过校验的中间产物时，可给脚本增加 `-FromPackage 'D:\Build\prior-stage\package'`。该目录必须有三个程序和对应的 SHA256SUMS.txt。脚本逐个校验后再打包。使用缓存前须确认缓存与当前提交一致。

- `package` 是待测程序目录，包含授权说明和校验表。便携 ZIP 中的顶层目录为 `Agent HUD`。
- `release` 中有安装 EXE、内含同一 EXE 的 ZIP、便携启动程序、完整便携 ZIP 和四项校验值。版本号 `0.6.14+58` 在附件名中写作 `0.6.14.58`。
- 这批 Windows 程序未签名。Microsoft 的签名只属于 WebView2 引导程序。若自行签名，应在生成依赖它们的归档前签名，重算校验值并复测最终下载包。

运行隔离安装测试时指定新目录。脚本会在测试目录里模拟安装、升级、故障恢复和卸载。

```powershell
$setup = (Get-ChildItem -LiteralPath "$out\release" -Filter '*-setup.exe').FullName
& .\src\tooling\windows-workbench\setup\Test-WorkbenchSetup.ps1 -Setup $setup -Package "$out\package" -TestDirectory "$out\test-install"
```

## 发布下载页

1. 在 [版本配置](../src/apps/desktop/src-tauri/tauri.session-chat.conf.json) 确认产品版本。同步 README、两页 HTML、媒体和文档链接。标签中保留加号，下载 URL 可写成 `v0.6.14%2B58`。更换仓库时还要替换组织名、仓库名及站点入口。
2. 从已审查的提交创建同版本 Git 标签。新建 GitHub Release 草稿，选中标签。把四个包、完整源码 ZIP、离线手册 ZIP、1080p60 介绍片、横竖版演示视频和图文素材包放进单独的发布目录。源码可用 `git archive --format=zip --prefix=Agent-HUD-Workbench/ -o ..\source.zip HEAD` 生成，上传前按页面链接命名。离线手册包含 docs 下的 index.html、Guide.html、site.css、site.js 和整个 media 目录，完整解压使用。
3. 在这个目录内为十个附件重新生成 SHA256SUMS.txt。确认目录没有日志、个人数据、开发机配置、签名密钥或缓存。上传全部十一个附件，核对文件名、大小和摘要后发布。

```powershell
$items = Get-ChildItem -File | Where-Object Name -ne 'SHA256SUMS.txt' | Sort-Object Name
if ($items.Count -ne 7) { throw '请核对七个附件' }
$items | ForEach-Object {
  (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLowerInvariant() + '  ' + $_.Name
} | Set-Content -LiteralPath .\SHA256SUMS.txt -Encoding ascii
```

## 部署展示站点

本项目的 [首页](https://phoenix0qi.github.io/Agent-HUD-Workbench/) 和 [手册](https://phoenix0qi.github.io/Agent-HUD-Workbench/Guide.html) 是独立静态文件。它们使用相对路径，发布时保留大小写。演示页面无需客户端、登录或本机服务。

1. 将已审查的 docs 目录连同 `.nojekyll` 提交到 main。该目录里的文件都可以被公开访问。
2. 在仓库的 **Settings → Pages → Build and deployment** 下选择 **Deploy from a branch**。选择 **main** 和 **/docs**，保存。详见 [GitHub Pages 发布源设置](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)。
3. 首次部署完成后用未登录的浏览器访问首页、Guide.html 和短片。检查手机宽度、主题、翻题、视频字幕、离线包和下载链接，并重新下载校验安装包。把首页地址填入仓库的 Website。
4. 其他静态服务器可直接托管 docs。视频需提供正确的 MP4 类型和分段读取，字幕使用 text/vtt。不要把本机总控制台、客户端数据或运行目录对公网开放。

需要回退页面时，从上一个正常的提交恢复 docs 后重新发布。程序和网站分别管理，已公开的程序包如需更正，应更新版本、同步下载链接并保留历史校验记录。用户安装回退见[操作说明](../README.zh-CN.md#安装前)。
