# 更新索引发布

日常测试包使用下一目标版本的预发布号，例如 `1.0.1-pre-1`、`1.0.1-pre-2`。产物和对应索引保存在 `release/<版本号>/`。收到正式发版请求后，切换为目标正式版本（例如 `1.0.1`），按下列流程重新构建并发布。

## Windows 与 macOS 联合发布

从同一干净提交生成 Windows x64 安装包和完整便携包，以及至少一个架构的 macOS DMG、完整应用 ZIP 和签名更新包。配置仓库外的生产更新签名密钥。Mac 同时需要 Developer ID Application 证书和 Apple 公证凭据。每个平台的实际安装、启动及升级在对应系统验收。

1. 运行 `npm run app:build` 生成 Windows 双包；在对应架构的 Mac 上运行 `npm run app:build:macos`。有签名凭据的 Mac 构建同时生成经公证的 `_update.app.tar.gz` 和 `.sig`。交叉构建的 Windows 包在实机验收。
2. 核对真实标签、上一公开标签和提交范围，用同一份最终中英文说明准备索引。Apple Silicon 默认选 arm64。增加 Intel 时在各命令重复传入 `--mac-arch arm64 --mac-arch x64`。

```sh
node scripts/release.mjs prepare --notes /path/to/final-release-notes.md
node scripts/release.mjs verify --notes /path/to/final-release-notes.md
```

3. 推送待发源码，准备目标为完整提交 SHA 的 Release 草稿，使用相同正文。上传 Windows 安装包、便携 ZIP、各自的签名与校验清单，上传 `release-metadata.json` 和其签名。每个选定的 Mac 架构上传 DMG、应用 ZIP、说明、构建信息、校验清单、更新包及其签名。索引由发布命令在最后写入。
4. 用 GitHub CLI 登录有发版权限的账号，运行 `node scripts/release.mjs publish`。脚本在公开前核对草稿、签名和资产，在公开后以无凭据请求重新下载核对，再提交对应通道索引。旧 Windows 客户端仍使用相同的 Windows 平台键。

macOS 更新要求完整应用位于可写的目录。应用会校验签名和资源，保存本地配置快照，整体替换应用包，并在更新缓存中保留旧应用的位置。手动升级使用对应架构的完整应用。

## 既有 Windows 发布流程

2026-10-28：alpha.33 [预发布](https://github.com/SerLiunx-ctrl/dbfolio/releases/tag/v1.0.0-alpha.33) 与 preview.json 已公开，八项公开文件下载、签名及资源预检通过。Release 与在线更新采用同一份最终双语说明，附真实提交记录及从 v1.0.0-alpha.28 开始的 Full Changelog。选择「预览版」通道检查更新；同版本会显示「当前没有可用的新版本」。本轮未执行实际客户端界面或完整安装升级，R06 保持待验收，详见 [R06 验收记录](https://github.com/SerLiunx-ctrl/dbfolio/blob/v1.0.0-alpha.74/docs/verification/r06.md)。

从 Windows 1.0.0 正式版起，稳定通道只提供正式版。为让预览用户也能升级到 1.0.0，发布时将验签后的 stable.json 同步至 preview.json。之后发布预览版时只更新 preview.json。

此目录保存实际已发布版本的 `stable.json` / `preview.json`。没有可下载的签名发布包时不放占位索引，以免把“未发布”误报成“已是最新版”。

1. 执行 `npm run app:build`，生成正式安装包、完整 portable 和 ZIP、独立校验清单；构建必须通过隔离的真实启动检查（可见窗口与前端 IPC 就绪）。再执行 `scripts/check-update-release.ps1`，核对签名、安装器资源及安装/便携两个入口的真实启动，资源自检不能替代启动验收。
2. 有签名私钥时，构建自动执行 `scripts/create-update-feed.ps1`；发布前用 `-NotesPath` 指定与 GitHub Release 正文一致的本地文件（含真实提交链接和 Full Changelog），重新生成索引。
3. 上传 `release/<版本>/` 的安装包、portable ZIP、两个 `.sig`、校验清单和 `release-metadata.json` / `.sig` 到对应 GitHub Release（标签 `v<版本>`）。
4. 从实际下载地址核对文件和签名后，将生成的 `preview.json`（预发布）或 `stable.json`（正式版）复制到本目录并提交推送。**最后发布索引，禁止先放索引后传包。**
5. 用已安装的前一版完成真实检查、下载、签名、退出保护、升级与就绪验证。没有完成这一步，R06 保持待验收。

第 4 步也可在 Windows 上使用本地发布脚本。先推送源码提交，准备好 GitHub Release 草稿，填写最终正文，并附齐第 3 步的 8 项资产。草稿的目标需指定完整提交 SHA，标签及预发布状态需与版本匹配。本地检出该版本并完成第 1 步，用有仓库发布及更新索引权限的账号登录 GitHub CLI 后，即可在仓库根目录运行以下命令。

```powershell
$version = (Get-Content package.json -Raw | ConvertFrom-Json).version
pwsh -File ./scripts/publish-prepared-release.ps1 -Version $version
```

此脚本使用 PowerShell 7.5 或更高版本，先下载资产并验签，再公开草稿、验证公开下载并更新对应通道的索引。已经公开的 Release 也可用同一命令继续校验或补发索引。

客户端地址在 `src-tauri/update-config.json`。索引是 Tauri 静态 JSON，额外包含签名元数据，绑定版本、地址、包签名及更新说明。私钥不得进入仓库，索引生成脚本不会自动上传或推送。

本机加密私钥保存于 `%USERPROFILE%/.dbfolio-signing/updater.key`，随机密码由同目录 `password.dpapi` 使用 Windows 当前账户保护。Windows DPAPI 文件不能作为跨电脑备份；发布者需要另行离线备份私钥与解密密码。其他打包机器可显式提供 `TAURI_SIGNING_PRIVATE_KEY` 和 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。私钥丢失可能导致现有客户端无法接收后续签名更新。

普通本地构建无私钥时仍可生成手动分发包，但不会生成在线更新索引。更新签名不是 Windows Authenticode 代码签名，不能替代后者改善系统安装信任提示。

便携版缓存位于 `%APPDATA%/data-workbench/updates/<任务ID>/`，包含 `plan.json`、`journal.json`、失败时的 `error.json`、完整更新包和 `app-before-update.db`。旧程序保留为原目录同级 `.dbfolio-old-<任务ID>`；不自动清理备份。失败后可在完全退出应用时执行缓存内 `DBFolio-update.exe --recover-update "<缓存路径>/plan.json"` 恢复程序目录。若已出现 `data-opened.json`，说明新版访问过本地数据，必须先确认数据库结构兼容，不能只恢复旧 EXE 或自动覆盖用户的 app.db。远程数据库及用户 SQLite 文件从不由更新器恢复。

Windows 便携版 alpha.101 使用随旧版运行的更新助手，从程序所在目录启动时目录替换可能报 Windows 错误 32。该版本请先退出 DBFolio 和更新提示，将新版便携 ZIP 完整解压到一个新目录，再用同一 Windows 账户双击新版 DBFolio.exe。会话、凭据、SQL 草稿、历史及设置会沿用，旧目录中的自建文件可继续访问。alpha.101 安装版可通过「帮助 → 检查更新」正常升级。

安装版安装前在相同缓存下生成 `installed-before-<ID>/`，保存旧 EXE、验证过的 web 和 `recovery.json`。数据库快照在缓存根目录；多次安装尝试保留不同快照，不覆盖第一次备份。旧程序资源可供修复，但不等同于恢复 NSIS 安装登记；需要完整回退安装状态时使用对应旧版安装包，并先核对本地数据兼容性。
