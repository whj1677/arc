# ARC · 本地工程理解工作台

**接手一个陌生工程，先用 ARC 打开它。**

## 下载与安装（Windows x64）

从 [GitHub Releases](https://github.com/whj1677/arc/releases) 下载当前版本。

- **安装版** `Arc-Setup-<version>.exe`。双击安装，默认目录为 `%LOCALAPPDATA%\Programs\Arc`，无需管理员权限。升级时关闭 ARC 后运行新版安装程序。升级和卸载都会保留 `%APPDATA%\Arc` 中的阅读记录、快照和设置。
- **便携版** `Arc-<version>-win-x64.zip`。完整解压到任意目录，双击 `Arc.exe`。升级时关闭 ARC，再将新版解压到新目录。便携版同样使用 `%APPDATA%\Arc` 保存数据。

未签名的 Beta 版本可能触发 Windows SmartScreen 提示。请确认文件来自发布页，并在 PowerShell 中计算下载文件的 SHA-256，与同一发布页 `SHA256SUMS.txt` 中同名文件对应的值比对。确认来源和哈希后，如需继续启动，可在 SmartScreen 中选择「更多信息」→「仍要运行」。

```powershell
Get-FileHash -Algorithm SHA256 -LiteralPath '.\Arc-Setup-1.0.0-beta.1.exe'
Get-FileHash -Algorithm SHA256 -LiteralPath '.\Arc-1.0.0-beta.1-win-x64.zip'
```

## 离线起步（无需 Node.js、Git 或 AI 账号）

1. 点击「体验示例」打开 TypeScript 工程「订单履约与支付回调」。从三层架构图选择组件，再到「功能走读」查看下单、支付回调和超时对账的预置走读。切换函数调用链、调用时间图、业务流程和协作关系，点击步骤核对源码。订单查询仅提供目录说明。
2. 点击「打开本地工程」并选择源码目录。ARC 只读扫描工程，生成本地 Tree-sitter 静态项目地图，支持符号搜索、1 跳调用关系、带行号的源码预览和编辑器跳转。

未检测到 Git 时，ARC 会自动使用内置的 `.gitignore` 过滤规则。

## 可选接入 AI 分析引擎

在「设置与 AI 引擎」中选择本机 **OpenAI Codex CLI（≥ 0.163.0，推荐）** 或 **DeepSeek Harness（DSH ≥ 0.2.1-rc.2，可选）**。ARC 提供 Codex 安装引导，检测到 CLI 后可一键登录。ARC 自带 Node.js 运行时，使用原生 Codex CLI 分析无需另外安装 Node.js。

接入后，可对冻结的源码快照执行只读架构分析与功能走读，也可选中组件、函数或步骤原位追问。功能子图按需生成，默认不会自动排队生成全仓子图。使用 AI 时，所选引擎的模型服务会接收分析所需的源码。

## 工作台能力

- **理解工程**涵盖「工程全貌」「功能走读」「工程资料」。阅读时可沿图中的源码依据跳转，也可将图表导出为 SVG 或高清 PNG。
- **协作开发 Beta**是独立的按需工作区。在「需求与开发」中先分析需求，审阅并批准文件范围后再执行。

## 从源码构建与开发

源码开发需要 Node.js 22.13+。Windows x64 安装包和便携版输出到 `release/`，首次打包需要联网获取 Windows 打包工具。

```powershell
npm ci
npm start
npm run typecheck
npm run build
npm test
npm run package
```
