# AUTO-MAS Cordis Desktop

<img src="desktop/app-icon.png" width="128" alt="AUTO-MASC" />

AUTO-MASC 桌面宿主负责窗口、文件对话框、托盘、系统通知和登录启动。它随包提供锁定版本的 AUTO-MAS Runtime 和桌面插件，WebUI 与业务插件由 Runtime 加载。

启用「桌面强化」并由 Desktop 启动 Runtime 时，托盘可打开当前数据文件夹、在该目录打开随包 Node.js 终端，以及通过插件市场批量升级已安装的 npm 插件。

**从 1.x 升级前请先备份。** Desktop 2.0.0 引入不兼容的插件接口和数据模型。请先阅读 [2.0.0 升级说明](docs/releases/2.0.0.md)，再选择数据目录。

## 启动与打包

使用 Node.js 24 或更新版本。在 Runtime 和桌面插件发布到 npm 后运行以下命令。

```sh
npm ci
npm start
```

也可使用发行页提供的 `runtime-npm-*.zip` 或 Runtime 项目构建出的本地 npm 归档。将归档及其 `index.json` 放在同一个目录，再执行以下命令。脚本按锁文件校验 Runtime 和桌面插件归档，并用同一份锁文件安装依赖。Runtime 内置的插件和 SDK 随 Runtime 归档一起校验。

```sh
npm run install:local -- "<npm 归档目录>"
npm start
```

Windows 上运行 `npm run package:dir` 生成 `release/win-unpacked`，或运行 `npm run package:desktop` 生成 NSIS 安装包和便携版。两个产物都包含 Runtime 和桌面插件。

Windows 安装向导可分别选择程序目录和数据目录。数据目录默认使用当前用户的 `%USERPROFILE%\.cordis-mas`。选择已有目录时，Runtime 会读取并更新该目录中的数据。要从空配置开始，请选择新目录。静默升级沿用上次安装的选择，卸载保留数据。

显式设置 `MAS_DATA_DIR` 可覆盖安装器保存的位置。便携版默认使用当前用户的 `.cordis-mas`，也可通过该环境变量指定数据目录。附着到已有 WebUI 时，数据位置由该 WebUI 的后端决定。

桌面宿主将 Electron 配置、Chromium 缓存和日志保存在所选数据目录的 `desktop-profile`。首次使用该目录时会复制旧 Electron 配置，原文件保留。附着模式仍使用本机选择的数据目录保存桌面缓存。

GitHub Actions 的「桌面发行」使用同一份 npm 锁文件，在各平台的 runner 上构建下列产物。

| 平台 | 架构 | 产物 |
| --- | --- | --- |
| Windows | x64 | NSIS 安装包、便携版 |
| Linux | x64 | AppImage |
| macOS | Intel x64、Apple Silicon arm64 | 各一个 DMG |

推送与 `package.json` 版本一致的新标签（例如 `v2.0.0`）后，四个打包任务都成功才会创建同一个 GitHub Release。工作流优先使用标签中的 `docs/releases/<版本号>.md` 作为发行说明，缺少该文件时由 GitHub 自动生成。标签触发的正式发行从 npm 官方源安装锁定依赖。

手动运行时，默认只保留 Actions 产物。需要用最新版工作流重新构建已存在的标签时，从 `main` 启动工作流、填写 `release_tag` 并勾选 `publish`。工作流会检出指定标签的源码，并使用同一个标签发布。手动构建也可通过发行标签指定已公开的 Runtime 归档。

macOS 默认生成临时签名（ad-hoc）的 DMG，下载后可能被 Gatekeeper 拦截。要生成正式签名和公证版本，在 Actions secrets 配置 `MAC_CSC_LINK`、`MAC_CSC_KEY_PASSWORD`、`APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD` 和 `APPLE_TEAM_ID`。Linux AppImage 下载后需要赋予执行权限。各平台都随包提供 Desktop 和 Runtime，业务插件的系统要求取决于对应插件。

如需连接已经运行的 WebUI，可设置 `MAS_DESKTOP_URL` 为该服务的回环 HTTP 地址，例如 `http://127.0.0.1:5141`。若对应服务要求令牌，还需设置 `MAS_TOKEN`。附着模式退出时，已存在的 Web 服务继续运行。
