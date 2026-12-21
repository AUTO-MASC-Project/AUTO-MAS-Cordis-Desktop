# AUTO-MAS Cordis Desktop

<img src="desktop/app-icon.png" width="128" alt="AUTO-MASC" />

从 [Desktop 2.1.0](docs/releases/2.1.0.md) 起，安装包提供 Electron、Node.js 与固定版本的 npm CLI，负责首次安装、启动、窗口、文件对话框、托盘、通知和登录启动。首次从旧版迁移时需联网安装 Runtime 和插件。此后它们由用户运行目录中的 npm 项目管理，升级 Desktop 时保留原有版本。

启用「桌面强化」并由 Desktop 启动 Runtime 时，可从托盘打开当前数据文件夹和随包 Node.js 终端。「预检运行环境更新」会通过插件市场批量检查 Runtime 和插件，列出版本变化与冲突。托盘仅执行只读预检，应用更新仍需在「插件市场 → 环境与依赖」中预检并确认。

## 安装与恢复

1. 首次启动需要联网。确认数据目录和可信的 npm 软件源，选择 Runtime，点击“下载并继续”。仅显示与当前 Node.js 和启动协议 2 兼容的版本。默认推荐软件源 latest 标签对应的稳定版本，若该版本不可用则推荐最新兼容稳定版。
2. Desktop 通过 npm 安装所选 Runtime，随后由该 Runtime 读取原有环境、列出兼容插件和版本。新安装默认勾选桌面强化。按需选择专项适配及其版本。点击“安装并启动”后，由 Runtime 调用 npm 校验 peer 依赖并安装插件。
3. 后续启动直接使用当前环境。桌面安装包负责更新 Electron、Node.js、npm CLI 和桌面原生功能。Runtime 与插件由插件市场调用 npm 更新。

从旧版迁移前，请退出程序并备份数据目录及外部数据库。首次引导会建议重新安装识别到的旧插件。外部数据库只能自动识别驱动，请手动核对其他插件。没有兼容版本的选装插件会保留原配置，稍后可以从市场安装。

在桌面端退出后，使用 `--repair-environment` 启动可重新安装，存在上一版本时也能切换到该版本。当前环境可用时，Runtime 会在新环境启动成功后再切换程序和软件源。当前入口已损坏时直接使用修复后的版本。恢复只切换程序，数据库和配置不会回滚。如新版本已经迁移数据，先确认兼容性或恢复备份。

安装状态保存在数据目录中的 `environment/state.json`。每次安装使用独立的 `environment/releases/<id>` 目录，包含 `package.json`、`package-lock.json` 和 `node_modules`。程序通过 `MAS_ENVIRONMENT_ROOT` 和 `MAS_NPM_CLI` 告知 Runtime 当前目录和 npm 入口。

## 启动与打包

使用 Node.js 24 或更新版本。运行以下命令即可启动桌面宿主。

```sh
npm ci
npm start
```

开发时可设置独立的 `MAS_DATA_DIR`，通过引导连接本机回环 HTTP 软件源安装候选版本。远程软件源须使用 HTTPS。

Windows 上运行 `npm run package:dir` 生成 `release/win-unpacked`，或运行 `npm run package:desktop` 生成 NSIS 安装包和便携版。这两种产物都需要在首次安装 Runtime 时联网。

Windows 安装向导可分别选择程序目录和数据目录。数据目录默认使用当前用户的 `%USERPROFILE%\.cordis-mas`。选择已有目录时，Runtime 会读取并更新该目录中的数据。要从空配置开始，请选择新目录。静默升级沿用上次安装的选择，卸载保留数据。

Windows 安装器先将新版解压到临时目录，核对文件数量与总字节数后再卸载旧版。升级 2.0.0 时，安装器会将旧程序内的数据库驱动依赖临时改用短路径，避免旧版卸载器移动文件时超出路径长度限制。卸载失败会尝试将这些目录移回原处。若提示恢复失败，请保留提示中的目录，检查文件占用和权限。

若提示新版文件复制失败，旧版可能已经卸载。请检查程序目录权限和剩余空间，解除文件占用后在原窗口重试。如果已退出安装器，重新安装时请确认选择原数据目录。

显式设置 `MAS_DATA_DIR` 可覆盖安装器保存的位置。便携版默认使用当前用户的 `.cordis-mas`，也可通过该环境变量指定数据目录。附着到已有 WebUI 时，数据位置由该 WebUI 的后端决定。

桌面宿主将 Electron 配置、Chromium 缓存和日志保存在所选数据目录的 `desktop-profile`。首次使用该目录时会复制旧 Electron 配置，原文件保留。附着模式仍使用本机选择的数据目录保存桌面缓存。

GitHub Actions 的「桌面发行」使用同一份 npm 锁文件，在各平台的 runner 上构建下列产物。

| 平台 | 架构 | 产物 |
| --- | --- | --- |
| Windows | x64 | NSIS 安装包、便携版 |
| Linux | x64 | AppImage |
| macOS | Intel x64、Apple Silicon arm64 | 各一个 DMG |

推送与 `package.json` 版本一致的新标签（例如 `v2.1.0`）后，四个打包任务都成功才会创建同一个 GitHub Release。工作流优先使用标签中的 `docs/releases/<版本号>.md` 作为发行说明，缺少该文件时由 GitHub 自动生成。标签触发的正式发行从 npm 官方源安装桌面端锁定依赖，构建时无需获取 Runtime 或业务插件。

手动运行时，默认只保留 Actions 产物。需要用最新版工作流重新构建已存在的标签时，从 `main` 启动工作流、填写 `release_tag` 并勾选 `publish`。工作流会检出指定标签的源码，并使用同一个标签发布。

macOS 默认生成临时签名（ad-hoc）的 DMG，下载后可能被 Gatekeeper 拦截。要生成正式签名和公证版本，在 Actions secrets 配置 `MAC_CSC_LINK`、`MAC_CSC_KEY_PASSWORD`、`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD` 和 `APPLE_TEAM_ID`。Linux AppImage 下载后需要赋予执行权限。业务插件的系统要求取决于对应插件。

如需连接已经运行的 WebUI，可设置 `MAS_DESKTOP_URL` 为该服务的回环 HTTP 地址，例如 `http://127.0.0.1:5141`。若对应服务要求令牌，还需设置 `MAS_TOKEN`。附着模式退出时，已存在的 Web 服务继续运行。
