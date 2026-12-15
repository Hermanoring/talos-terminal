# MARGIN CALL · TALOS 0.1.0-exp · 打包说明

> 本文只讲「怎么打成三端独立应用、打了什么、怎么验的」。
> 产品口径、玩法与数值见 `endfield-arch.md` / `mc-extract.md`；视觉见 `theme-notes.md`；验收见 `qa-report.md`。

- 打包日期：2026-12-14 15:23（本地时区 +08:00）
- 应用名：`MARGIN CALL · TALOS`（副标：塔罗斯轨道交易所 · TALOS-II）
- 版本：`0.1.0-exp`　Android `versionCode 1001`　appId / applicationId：`com.meridian.talos`
- 打包根：`D:\EndfieldMC`（与 `D:\Baker` 完全分离：不共用存档、不共用版本、不共用进程）

---

## 0. 结论：三件套与自检

| 产物 | 路径 | 字节 | SHA256 |
|---|---|---|---|
| Android APK | `D:\EndfieldMC\release\BAKER-TALOS-0.1.0-exp.apk` | 2,500,213 | `490104D2B7AAD47367D6E733724F24F2DA810A21117FB00160764DA273321F9A` |
| Windows 安装包 | `D:\EndfieldMC\release\TalosTerminal-Setup-0.1.0-exp.exe` | 83,615,278 | `889A293DE60DF7FC7A425D41267A61C123F9D225D1EE115DF199C3F40A29FFBC` |
| Windows 便携版 | `D:\EndfieldMC\release\TalosTerminal-Portable-0.1.0-exp.exe` | 83,395,420 | `FDDEEEA979175E3A124BD1F76834B889582D9530A712F387101226C517DF97EC` |

清单：`D:\EndfieldMC\release\SHA256-0.1.0-exp.txt`（每行 `SHA256  字节数  文件名`，UTF-8 无 BOM）。
校验：`Get-FileHash -Algorithm SHA256 <文件>` 对上表即可（`verify.ps1` 每次发布都会逐行重算比对）。

自检汇总（`build.ps1` 第 5/6 节 + `verify.ps1`，全部 exit 0）：

- `verify.ps1`：**PASS 48/48，11 秒，全部通过**
- `aapt2 dump badging`：`package: name='com.meridian.talos' versionCode='1001' versionName='0.1.0-exp' compileSdkVersion='34'`、`sdkVersion:'24'`、`targetSdkVersion:'34'`、`application-label:'MARGIN CALL · TALOS'`、`launchable-activity: name='com.meridian.talos.MainActivity'`
- 载荷同一性：`index.html` 的 SHA256 在 `app\` / APK `assets/www/` / asar `app/` **三处完全相同** = `ed581c11b4d5df269576ff6bfab88b9ef4e2bcf27a01f31e5fa3ea79ada6ca90`
- 包内文档：`docs/qa-report.md` = **14,200 B**（含 §8 终验），APK 与 asar 内尺寸一致；包内 docs 共 5 个 md
- 桌面两个 exe 内嵌同一份载荷：7za 列目录均为 **73 个文件 / 283,542,686 字节**（含 `TalosMarginCall.exe` 188,762,624 B、`resources\app.asar` 2,501,021 B），与 `desktop\dist\win-unpacked` 同源；该 asar 已由 `asar-check.js` 验到 15/15
- 桌面冒烟（真打包、非开发模式）：`packaged=true`、`title=MARGIN CALL · TALOS`、`appId=com.meridian.talos`、`electron 33.4.11 / chrome 130.0.6723.191`、窗口 1281×800、端口 47328、`jsErrors=[]`、`railCount=13`、`pageCount=13`、`scriptCount=15`、`appVersion=0.1.0-exp`

---

## 1. 模板来源与「没有动 Baker」的证据

| 端 | 模板 | 处理 |
|---|---|---|
| Windows | `D:\Baker\desktop`（Electron 33.4.11 + electron-builder 25.1.8） | 复制 `main.js` / `preload.js` / `package.json` 骨架，改写标识与端口；`app/` 换成 EndfieldMC 的产物 |
| Android | `D:\Baker\android`（AGP 8.5.2 / Gradle 8.7 / compileSdk 34） | 复制工程骨架，改 applicationId / 包路径 / 版本 / 应用名 / 签名；`assets/www` 换成同一份产物 |

- 对 `D:\Baker` **只读**：所有复制都是「读出」，没有任何写入。唯一对 Baker 的**构建期依赖**是 `desktop\node_modules` 目录联接（见 §5.2）与 JDK/Gradle/SDK 工具链，二者都不写入 Baker。
- 独立性的三层证据：① 应用标识 `com.meridian.talos`（无 `io.baker.*` / `ai.baker.*` 残留，`build.ps1` 第 1 节与 `asar-check.js` 都断言）；② 桌面端口段 `47328-47331`（Baker 用 47318-47321），浏览器存储天然按 origin 隔离；③ 桌面 `userData` 为 `%APPDATA%\TalosMarginCall`（`app.setName('TalosMarginCall')`），Android 按包名隔离 WebView 存储 —— 存档键 `mc.talos.0.1.0-exp.<slot>` 不会与 Baker 撞。
- 包内无 `sw.js`：三处（`app/`、APK、asar）都确认没有 service worker，也就不会命中 Baker 的缓存清单。

---

## 2. 改动的标识清单

### 2.1 桌面（`D:\EndfieldMC\desktop`）

| 项 | 值 | 位置 |
|---|---|---|
| 包名 / productName | `talos-margin-call` / `TalosMarginCall` | `package.json` |
| 版本 | `0.1.0-exp` | `package.json` `version` |
| appId | `com.meridian.talos` | `package.json` `build.appId` + `main.js` `APP_ID` |
| 窗口标题 | `MARGIN CALL · TALOS` | `main.js` `APP_TITLE`、`<title>` |
| userData | `%APPDATA%\TalosMarginCall` | `main.js` `APP_NAME`（`app.setName` 必须在取 userData 之前） |
| 本地服务端口 | `47328/47329/47330/47331`（取第一个可用） | `main.js` `PORTS` |
| 窗口 | 1280×800，`frame` 可配置（默认有边框），尺寸/全屏/置顶写 `userData\talos-settings.json` | `main.js` `WIN_DEFAULTS` |
| 图标 | 自绘 `build\icon.ico`（16/32/48/64/128/256 多尺寸） | `build\icon.ico` |
| 产物名 | `TalosTerminal-Setup-0.1.0-exp.exe` / `TalosTerminal-Portable-0.1.0-exp.exe` | `package.json` `nsis/portable.artifactName` |

壳的行为保留 Baker 版：无外部依赖的静态服务器（`127.0.0.1` 随机段内端口，只服务 `app/`）、单实例锁、外链走系统浏览器、`preload.js` 只暴露窗口控制（最小化/最大化/关闭/置顶/边框开关），`contextIsolation: true` + `nodeIntegration: false`。

### 2.2 Android（`D:\EndfieldMC\android`）

| 项 | 值 | 位置 |
|---|---|---|
| applicationId / namespace | `com.meridian.talos` | `app/build.gradle` |
| versionCode / versionName | `1001` / `0.1.0-exp` | `app/build.gradle` |
| 应用名 | `MARGIN CALL · TALOS` | `res/values/strings.xml` `app_name` |
| Java 包路径 | `app/src/main/java/com/meridian/talos/MainActivity.java` | — |
| 启动页 | `file:///android_asset/www/index.html` | `MainActivity.START_URL` |
| 主题底色 | `#FF0B0B0A`（= `--mc-bg`） | `res/values/colors.xml`、`MainActivity.BG` |
| minSdk / targetSdk / compileSdk | 24 / 34 / 34 | `app/build.gradle` |
| 签名 | `talos-release.jks`（keystore `talos`，PKCS12，RSA 2048，10000 天） | `android\talos-release.jks` |
| 图标 | 自绘 `mipmap-*/ic_launcher.png`(48/72/96/144/192) + `ic_fg.png`(108/162/216/324/432) | `res/mipmap-*` |
| 权限 | 无（0 条 `uses-permission`，应用只加载本地 asset） | `AndroidManifest.xml` |
| 工程名 | `TalosMarginCall` | `settings.gradle` `rootProject.name` |

WebView 加固沿用 Baker 口径：禁 `file://` 跨域读取、禁网络子资源（`BLOCK_NETWORK_LOADS`，离线可用）、DomStorage 开、混合内容 `NEVER_ALLOW`、`route()` 只放行 `file:` / `about:`、返回键 = `goBack()`。

---

## 3. 目录结构

```
D:\EndfieldMC
├─ app\                       产品唯一真源（html/js/css/assets/docs）——打包只读它
├─ desktop\
│  ├─ main.js  preload.js  package.json
│  ├─ build\icon.ico
│  ├─ app\                    构建时从 ..\..\app 同步（勿手改）
│  ├─ node_modules\           → D:\Baker\desktop\node_modules（目录联接，构建期只读）
│  └─ dist\                   electron-builder 工作区（win-unpacked 等）
├─ android\
│  ├─ app\src\main\assets\www  构建时从 ..\..\app 同步（勿手改）
│  ├─ talos-release.jks
│  └─ ...（gradle 工程）
├─ build\
│  ├─ build.ps1               一键三端打包
│  ├─ verify.ps1              产物自检（48 项）
│  ├─ asar-check.js           asar 载荷检查（node）
│  ├─ setup-node-modules.ps1  建 node_modules 联接
│  ├─ make-icons.ps1          自绘图标（PNG/ICO/mipmap）
│  └─ logs\                   构建与自检日志、冒烟截图
├─ release\                   三件套 + SHA256 清单（发布目录）
└─ docs\                      本文件与其余 5 份文档
```

---

## 4. 构建环境（本机实测）

| 组件 | 路径 / 版本 |
|---|---|
| Node | `D:\DSH\resources\runtime\primary-runtime\dependencies\node\bin\node.exe`，v24.21.0 |
| Electron | 33.4.11（`node_modules\electron\dist\electron.exe` 已有，离线可用） |
| electron-builder | 25.1.8 |
| JDK | `D:\Baker\tools\jdk17\jdk-17.0.21.1+2`（`JAVA_HOME` 由脚本注入） |
| Gradle | `D:\Baker\tools\gradle-8.7\gradle-8.7\bin\gradle.bat`（8.7） |
| Android SDK | `D:\Baker\tools\android-sdk`（platform 34、build-tools 34.0.0，`local.properties` 已写死） |
| AGP / Gradle 依赖 | AGP 8.5.2 等已在 `~\.gradle\caches`，可离线构建 |

工具链全部是本机既有路径（含 JDK/Gradle/SDK 复用 Baker 的 `tools\`），**不需要联网、不需要下载 Electron/NSIS**（`%LOCALAPPDATA%\electron-builder\Cache` 已有 nsis/winCodeSign）。

---

## 5. 构建入口与命令

### 5.1 一键（推荐）

```powershell
# 全流程：同步 → APK → Setup/Portable → 哈希 → badging → verify（48 项）
powershell -NoProfile -ExecutionPolicy Bypass -File D:\EndfieldMC\build\build.ps1

# 常用开关
#   -SkipApk        只打桌面
#   -SkipExe        只打 APK
#   -SyncOnly       只把 app\ 同步进 desktop\app 与 assets\www
#   -SkipVerify     出包不跑自检（发版别用）
```

开工前脚本会 `$env:ELECTRON_RUN_AS_NODE = $null`（**Chromium 打包前必须清掉**，否则 electron 以 node 模式启动、窗口起不来），并注入 `JAVA_HOME`、`CSC_IDENTITY_AUTO_DISCOVERY=false`（无证书，跳过签名探测）。

### 5.2 裸命令（等价，便于排障）

```powershell
# 0) 构建期依赖：node_modules 必须用目录联接，不能复制
cmd /c mklink /J D:\EndfieldMC\desktop\node_modules D:\Baker\desktop\node_modules
#    原因见 §7「pnpm isolated 布局」——复制会把 junction 解引用成实体目录，包解析全断

# 1) 同步载荷（app 是唯一真源）
robocopy D:\EndfieldMC\app D:\EndfieldMC\desktop\app /MIR /XF _* *.map *.log
robocopy D:\EndfieldMC\app D:\EndfieldMC\android\app\src\main\assets\www /MIR /XF _* *.map *.log
copy D:\EndfieldMC\docs\*.md D:\EndfieldMC\desktop\app\docs\
copy D:\EndfieldMC\docs\*.md D:\EndfieldMC\android\app\src\main\assets\www\docs\

# 2) Android
$env:JAVA_HOME='D:\Baker\tools\jdk17\jdk-17.0.21.1+2'
& 'D:\Baker\tools\gradle-8.7\gradle-8.7\bin\gradle.bat' -p D:\EndfieldMC\android assembleRelease

# 3) Windows
$env:ELECTRON_RUN_AS_NODE=$null
cd D:\EndfieldMC\desktop
node node_modules\electron-builder\out\cli\cli.js --win nsis portable --x64

# 4) 自检
powershell -NoProfile -ExecutionPolicy Bypass -File D:\EndfieldMC\build\verify.ps1
```

实测耗时：`build.ps1` 全流程 **57 秒**（gradle 16 秒 + electron-builder 约 30 秒 + 哈希/badging 数秒），`verify.ps1` **11 秒**。

---

## 6. 载荷与同步细则

- `D:\EndfieldMC\app` 是唯一真源；`desktop\app` 与 `android\...\assets\www` 都是它的镜像（`/MIR`，会自动删掉多余文件）。
- 排除 `_*`、`*.map`、`*.log`、`.DS_Store`、`Thumbs.db`；`docs\*.md` 全量随应用分发。
- 本次冻结载荷：**36 个文件 / 2,224,083 字节**（同步后含 docs 为 41 个文件 / 2.3 MB）。
- 冻结指纹（`build\logs\app-fingerprint.txt`，逐文件 `路径 字节 SHA256`）：
  - `app\index.html` = `ed581c11b4d5df269576ff6bfab88b9ef4e2bcf27a01f31e5fa3ea79ada6ca90`
  - 全量载荷聚合指纹 = `48367418dc4794f465f75a61d498865a6f6031225340f752cdea4b94ed2560be`
  - 最新改动文件：`app\js\ui.js` 15:21:00（净值曲线单点空态）
- 打包期间与打包后**不再改产品文件**；要重打就整体重跑 `build.ps1`，三件套与清单会一起刷新。

---

## 7. 踩过的坑（复现时注意）

1. **pnpm isolated 布局的 node_modules 不能 robocopy**。顶层只有 `electron`/`electron-builder`/`.bin`/`.pnpm`，859 个依赖是指向 `.pnpm` 的**绝对路径 junction**；`robocopy /MIR` 会解引用成实体目录（543 MB / 6682 文件 → 1384 MB / 23286 文件），随后 `require` 链断裂：先 `Cannot find module 'builder-util'`，手工补顶层联接后又出现 `path-scurry` 的 `Class extends value undefined`（Node 24 直接加载了 `.ts`）。正解：`mklink /J` 复用原树。`setup-node-modules.ps1` 已封装并校验 `electron-builder --version` / `electron.exe` / `@electron/asar` 三件事。
2. **PowerShell 5.1 读无 BOM 的 UTF-8 .ps1 会按 GBK 解码**，中文注释能把脚本解析炸掉（`UnexpectedToken`）。所有 `.ps1` 必须存成 **UTF-8 with BOM**；用编辑器/工具改完脚本要复查首三字节 `EF BB BF`。
3. **aapt2 报 `注释中不能出现字符串 "--"`**：`res/values/colors.xml` 里的 XML 注释不能写 `--mc-bg` 这种双横线。注释改写即可（本次已改）。
4. **PS 5.1 的 `Get-Content -Raw` 默认按 ANSI 解码**，读中文 JSON 会把引号吃掉导致 `ConvertFrom-Json` 失败。`verify.ps1` 里统一改用 `[IO.File]::ReadAllText($p, [Text.Encoding]::UTF8)`。
5. **`local.properties` 只能用 ISO-8859-1 语义的 ASCII 写**（`sdk.dir=D\:\\Baker\\tools\\android-sdk`），写中文注释会让 gradle 读失败。
6. **无代码签名证书**：electron-builder 每次报 `no signing info identified, signing is skipped`，属正常；APK 用自签 `talos-release.jks`。

---

## 8. 自检脚本覆盖了什么

`verify.ps1` 共 48 项，分 7 组：

| 组 | 内容 |
|---|---|
| A 产物与哈希 | 三个文件存在；`SHA256-0.1.0-exp.txt` 每行的 hash + 字节数与磁盘实算一致 |
| B APK 载荷 | zip 里 `assets/www/{index.html,js/app.js,js/engine.js,css/mc-theme.css,assets/splash.svg}` 齐；`docs/*.md ≥ 5`；`index.html` 含 `MARGIN CALL` / `TALOS`；`mc-rail__btn` = 13；`script src` = 15；无 `sw.js` |
| C APK 元数据 | `aapt2 dump badging`：包名 / versionCode 1001 / versionName 0.1.0-exp / label / targetSdk 34 / minSdk 24 / launchable-activity |
| D 权限 | 零 `uses-permission` |
| E 桌面 asar | `asar-check.js` 15 项：`app/index.html` 品牌串、rail 13、脚本 15、9 个关键资源、`app/docs/*.md ≥ 5`、无 Baker 包名；条目数 > 30 |
| F 桌面冒烟 | 真跑 Portable：`TALOS_SMOKE=1` 起窗 → 拿 `document.title` / origin / 端口段 47328-47331 / 窗口 1276-1300×790-810 / 品牌串 / rail 13 / 页面 13 / 脚本 15 / `day ≥ 1` / 版本号 / splash 已收 / canvas ≥ 1 / `jsErrors` 为空 / 截图落盘 |
| G 残留 | 载荷内无 service worker |

冒烟开关（`main.js`）：`TALOS_SMOKE=1`、`TALOS_SMOKE_OUT=<png>`、`TALOS_SMOKE_JSON=<json>`。手工验证一条命令行即可：

```powershell
$env:ELECTRON_RUN_AS_NODE=$null
$env:TALOS_SMOKE='1'; $env:TALOS_SMOKE_JSON='D:\EndfieldMC\build\logs\smoke-manual.json'
& 'D:\EndfieldMC\release\TalosTerminal-Portable-0.1.0-exp.exe'
```

日志与证据：`build\logs\{final-build.out.txt, apk-badging.txt, asar-check.json, smoke-portable.json, smoke-portable.png, app-fingerprint.txt}`，汇总 `build\last-verify.json`。

---

## 9. 已知限制（0.1.0-exp）

- **exp 版**：数值与平衡仍在调，存档不保证向后兼容（键名带版本号 `mc.talos.0.1.0-exp.*`，升级后旧档不自动迁移）。
- **未签名**：exe 无 Authenticode 证书（Windows 会提示「未知发布者」）；APK 用自签 keystore，**不能上架**，需要正式签名才能分发。
- **仅 x64 Windows / Android 7.0+（minSdk 24）**：未出 macOS / Linux / arm64 / 平板与横屏专门适配（窄屏走 `≤900px` 底栏折叠布局，可用但不是移动端优先设计）。
- **离线**：APK 内 WebView 禁网络子资源；Web/桌面版只服务本地静态文件，无 CDN 依赖。
- **构建期依赖 Baker 工具链**：JDK/Gradle/Android SDK 与 `desktop\node_modules` 复用 `D:\Baker\tools` 与 `D:\Baker\desktop\node_modules`（只读）。要彻底断开，把 `tools\jdk17`、`tools\gradle-8.7`、`tools\android-sdk` 与 `desktop\node_modules` 复制到独立位置后改 `build.ps1` 顶部常量即可。
- **图标是自绘占位**：`make-icons.ps1` 生成（黄环 + 骨白六边形 + 红站点），可随时替换为正式美术稿；换图后重跑 `make-icons.ps1` 再打包。

---

## 10. 复现 / 重打 / 回滚

```powershell
# 从干净状态重打（不会动 app\ 与 D:\Baker）
Remove-Item D:\EndfieldMC\desktop\dist -Recurse -Force
Remove-Item D:\EndfieldMC\release\* -Force
powershell -NoProfile -ExecutionPolicy Bypass -File D:\EndfieldMC\build\build.ps1
```

- 只重打 APK：`build.ps1 -SkipExe`；只重打 exe：`build.ps1 -SkipApk`。
- 回滚：`release\` 每次构建整盘刷新，保留旧版请自行归档 `BAKER-TALOS-0.1.0-exp.apk` 三件套 + 清单（发布目录只保证「当前版本」）。
- 安装验证：Setup 默认装到 `%LOCALAPPDATA%\Programs\TalosTerminal`（perMachine=false，可改目录），卸载不清 `%APPDATA%\TalosMarginCall`（`deleteAppDataOnUninstall: false`，避免误删存档）。

---

*生成方式：`build.ps1` 全流程 + `verify.ps1`（48/48）；文中所有字节数与哈希均为 2026-12-14 15:23 最终构建实测值。*

---

## v0.2.0 打包（2026-12-14）

### 1. 模板与版本口径

- 模板沿用 v0.1.0-exp：Baker 的 `desktop` 壳（Electron 33.4.11）、`android` 壳（WebView + 本地 asset 服务）、`build/icon.ico`、`desktop\node_modules` 链接；**`D:\Baker` 全程只读，未修改**。
- 展示版本 `0.2.0`：`MC.CONST.APP_VERSION='0.2.0'`（`window.MC.APP_VERSION` 同值），UI 显示 0.2.0。
- 存档命名空间**故意保持** `MC.VERSION='0.1.0-exp'`，localStorage 键前缀仍 `mc.talos.0.1.0-exp.`（兼容旧档；导出文件名/页脚里的 `0.1.0-exp` 属预期，与展示版本 0.2.0 不同）。
- 桌面 `package.json` version → `0.2.0`；Android `versionCode 2001` / `versionName "0.2.0"`；appId/applicationId 仍 `com.meridian.talos`；应用名仍 `MARGIN CALL · TALOS`；**不引入 sw / service worker**。

### 2. 相对 v0.1 的配置/脚本改动

| 文件 | 改动 |
|---|---|
| `desktop/package.json` | `version` 改 `0.2.0`；`copyright` 改 `MARGIN CALL · TALOS 0.2.0`（`artifactName` 模板不变） |
| `desktop/main.js` | 头注释改 v0.2.0；`APP_VER='0.2.0'`；`SMOKE_PROBE` 的 `appVer` 改读 `MC.CONST.APP_VERSION \|\| MC.APP_VERSION \|\| MC.VERSION`，新增 `saveVersion = MC.VERSION`（用于断言存档命名空间仍 `0.1.0-exp`） |
| `android/app/build.gradle` | `versionCode 1001 → 2001`；`versionName "0.1.0-exp" → "0.2.0"`（`applicationId`/签名/keystore 不变） |
| `build/build.ps1` | `$VER='0.2.0'`；头注释更新；docs 门槛 10→11 且复制前清旧 md；必需文件加 `js\chart.js`、`docs\qa-report.md`、`docs\v0.2-audit.md`、`docs\v0.2-plan.md`、`docs\v0.2-guide.md`、`docs\v0.2-team.md`、`docs\pack-notes.md`；桌面构建前清 `dist\` 旧产物；exe/哈希清单/注释行改用 `$VER`；badging 断言 `versionCode='2001'`/`versionName='0.2.0'`/`package='com.meridian.talos'`；gradle / electron-builder / aapt2 调用期间临时 `$ErrorActionPreference='Continue'`（PS 5.1 把原生命令 stderr 当终止错误，javac 的「注: 使用了已过时的 API」会把构建打断，改按退出码判失败） |
| `build/verify.ps1` | `$VER='0.2.0'`；新增 `$AppSrc/$DocsSrc/$srcIndexSha/$srcQaBytes/$apkIndexSha`；B 组加 `assets/www/js/chart.js`、docs ≥11、16 个脚本标签、zip 内 `index.html` SHA256 与 app 源一致、zip 内 `docs/qa-report.md` 与源同尺寸；C 组断言 `versionCode 2001` / `versionName 0.2.0`；E 组加 asar `index.html` SHA256 与源/APK 三处一致、docs ≥11 且 `qa-report.md` 同尺寸；F 组 16 脚本、展示版本 0.2.0、存档命名空间 0.1.0-exp；共 **55** 项；aapt2/node 调用处临时放宽 EAP |
| `build/asar-check.js` | 脚本数 15→16（含 `app/js/chart.js`）；assets 加 `chart.js`；docs ≥11；新增 `qa-report.md` 存在且与源同尺寸检查；`extractBuf()` 按 `path.sep` 传参（`@electron/asar` 3.x 在 Windows 上嵌套路径必须用反斜杠）；Baker 残留扫描范围限定 `.js/.html/.css/.json`（`docs/*.md` 合法提及 Baker 模板来源，不参与扫描）；共 **18** 项 |
| `docs/pack-notes.md` | 本文件末尾追加本节 |

### 3. 载荷

- 源：`D:\EndfieldMC\app` **37 个文件**；`D:\EndfieldMC\docs` **11 个 md**：`content-notes`、`endfield-arch`、`mc-extract`、`pack-notes`、`qa-report`、`release-notes-0.1.0`、`theme-notes`、`v0.2-audit`、`v0.2-guide`、`v0.2-plan`、`v0.2-team`。
- `build.ps1` 全量同步到 `desktop\app\` 与 `android\app\src\main\assets\www\`（两处均 48 文件 / 约 2.7 MB），复制前清旧文件；`main.js`/`preload.js`/`package.json` 等壳文件留在 `desktop\` 根；`test/`、临时脚本、`app/docs` 不进包。
- 新增 `app/js/chart.js`（20,406 B，SHA256 `7affb92a859dbb290834337f35b68557ee2f29dc829c9d2414a88a7c7ac6973a`）；`index.html` 含 13 个 rail 按钮、16 个 `<script>` 标签（含 chart.js），SHA256 `d728cf3a2ab46f52a1bbc994eea0e932c6061f4029784b2e29f81f895747e99a`。
- `docs/qa-report.md`：**360 行 / 37,098 B**（含 v0.2.0 终验 ALL GREEN：engine 294/0、mc-ui 198 checks、ui.html 30/30）。

### 4. 产物

| 文件 | 说明 |
|---|---|
| `release\BAKER-TALOS-0.2.0.apk` | Android release（自签 keystore，内嵌 assets/www） |
| `release\TalosTerminal-Setup-0.2.0.exe` | Windows NSIS 安装版（x64） |
| `release\TalosTerminal-Portable-0.2.0.exe` | Windows 便携版（x64） |
| `release\SHA256-0.2.0.txt` | 上表三件套的 `SHA256  字节数  文件名`（UTF-8 无 BOM，3 行 + 注释头） |

最终字节数与 SHA256 **以 `release\SHA256-0.2.0.txt` 为准**（不在正文写死，避免循环引用）。v0.1.0-exp 的三件套与 `SHA256-0.1.0-exp.txt` 仍保留在同一 `release\` 目录，未删除。

### 5. 自检（最终构建实测）

- `build.ps1` 全流程通过；`build\verify.ps1` 汇总 **PASS 55/55**（约 10 秒），末行「全部通过。」。
- `aapt2 dump badging release\BAKER-TALOS-0.2.0.apk`：
  `package: name='com.meridian.talos' versionCode='2001' versionName='0.2.0' platformBuildVersionName='14' platformBuildVersionCode='34' compileSdkVersion='34' compileSdkVersionCodename='14'`；`sdkVersion:'24'`；`targetSdkVersion:'34'`；`application-label:'MARGIN CALL · TALOS'`。
- APK zip：`assets/www/index.html` 含 `MARGIN CALL` / `TALOS`，`assets/www/js/chart.js` 存在，`assets/www/docs/*.md` **11 个**，`index.html` SHA256 与源一致（见上），`docs/qa-report.md` 与源同尺寸 37,098 B。
- `asar-check.js` **18/18**：`app/index.html`、`app/js/chart.js`、16 脚本、docs 11、`qa-report.md` 37,098 B；`app.asar` 内 `index.html` SHA256 与源、APK 三处一致。
- Portable 冒烟（`TALOS_SMOKE=1`）：`packaged=true`、electron 33.4.11 / chrome 130.0.6723.191；窗口标题 `MARGIN CALL · TALOS`，`document.title='MARGIN CALL · TALOS — D001'`；本地服务 `http://127.0.0.1:47328`（47328-47331 专用段）；窗口 1282×800；13 页面容器 / 16 脚本；`appVersion=0.2.0`、`saveVersion=0.1.0-exp`；`jsErrors=[]`；截图 `build\logs\smoke-portable.png`。
- 证据：`build\logs\{build-v020.out.txt, verify-v020.out.txt, apk-badging.txt, gradle.log, electron-builder.log, asar-check.json, smoke-portable.json, smoke-portable.png}`。

### 6. 隔离与兼容

- 端口 47328-47331（Baker 用 47318-47321）；`userData` 仍 `%APPDATA%\TalosMarginCall`；localStorage 前缀不变；安装默认 `%LOCALAPPDATA%\Programs\TalosTerminal`，卸载不清存档。
- APK 内 WebView 禁网络子资源；桌面/离线版只服务本地静态文件，无 CDN。
- **包内本文件的最终性**：先写入本节（正文不写死最终哈希）→ 同步 docs → 整体重打 APK/asar；因此三件套内 `docs/pack-notes.md` 与 `docs\pack-notes.md` 完全一致，最终哈希以 `release\SHA256-0.2.0.txt` 为准。

### 7. 已知限制（0.2.0）

- 存档键前缀/导出文件名仍带 `0.1.0-exp`（刻意兼容旧档），与展示版本 0.2.0 不一致属预期。
- 未签名 exe（未知发布者提示）/ 自签 APK 不可上架；仅 x64 Windows / Android 7.0+（minSdk 24）；图标仍为占位；构建期依赖 `D:\Baker` 工具链只读；无 sw/service worker；离线。

### 8. 与 v0.1.0-exp 差异摘要

- 展示版本 0.2.0；Android `versionCode 1001→2001`；产物名 0.2.0；新增 `chart.js` 使脚本 15→16；docs 5→11；`verify.ps1` 48→55 项；`asar-check.js` 15→18 项；新增 APK/asar 与源 `index.html` SHA256 三处一致、`qa-report.md` 同尺寸检查；修复 PS 5.1 原生命令 stderr 中断与 Windows 下 asar 嵌套路径提取；Baker 残留扫描排除 `docs/*.md`。

---

## v0.3.0 打包（2026-12-15）

### 1. 模板与版本口径

- 模板沿用 v0.1.0-exp / v0.2.0：Baker 的 `desktop` 壳（Electron 33.4.11）、`android` 壳（WebView + 本地 asset 服务）、`build/icon.ico`、`desktop\node_modules` 链接；**`D:\Baker` 全程只读，未修改**。
- 展示版本 `0.3.0`：`MC.CONST.APP_VERSION='0.3.0'`（`window.MC.APP_VERSION` 同值），顶栏 `#mc-ver` 与设置页显示 0.3.0。
- 存档命名空间**故意保持** `MC.VERSION='0.1.0-exp'`，localStorage 键前缀仍 `mc.talos.0.1.0-exp.`（兼容旧档；导出文件名/页脚里的 `0.1.0-exp` 属预期，与展示版本 0.3.0 不同）。
- 桌面 `package.json` version → `0.3.0`；Android `versionCode 3001` / `versionName "0.3.0"`；appId/applicationId 仍 `com.meridian.talos`；应用名仍 `MARGIN CALL · TALOS`；**不引入 sw / service worker**。
- 外壳改为顶栏 `#mc-topnav` 一级 10 组（`data-nav`）+ 二级 `#mc-subnav`，页面容器 16 个 `#mc-page-*`（旧左侧 rail 移除）。

### 2. 相对 v0.2.0 的配置/脚本改动

| 文件 | 改动 |
|---|---|
| `desktop/package.json` | `version` 改 `0.3.0`；`copyright` 改 `MARGIN CALL · TALOS 0.3.0`（`artifactName` 模板不变） |
| `desktop/main.js` | 头注释改 v0.3.0；`APP_VER='0.3.0'`；`SMOKE_PROBE` 去掉 rail 断言，改采 `#mc-topnav [data-nav]` 组数/列表、`.mc-page` 与 `[id^="mc-page-"]` 计数、默认页 `.on`、`#mc-ver` 文本、16 脚本数（保留 `appVersion` / `saveVersion` 等） |
| `android/app/build.gradle` | `versionCode 2001 → 3001`；`versionName "0.2.0" → "0.3.0"`（`applicationId`/签名/keystore 不变） |
| `build/build.ps1` | `$VER='0.3.0'`；头注释更新；docs 门槛 11→13；必需文件加 `docs\v0.3-guide.md`；新增 index.html 按实自检（16 个 `<script src>` 且逐一存在、`data-nav="` 10 组、`id="mc-page-*"` 16 个）；badging 断言 `versionCode='3001'` / `versionName='0.3.0'`；exe/哈希清单/注释行改用 `$VER` 派生 0.3.0 |
| `build/verify.ps1` | `$VER='0.3.0'`；B 组：docs ≥13、`assets/www/docs/v0.3-guide.md` 存在、index.html 含 `mc-topnav` / 10 组 `data-nav` / 16 个 `#mc-page-*` / 16 脚本 / 展示版本 0.3.0；C 组断言 `versionCode 3001` / `versionName 0.3.0`；E 组 docs ≥13 并新增 asar `package.json` version 0.3.0；F 组 rail 13 页断言改为 topnav 10 组、16 个 `#mc-page-*`、UI 版本号 0.3.0；**冒烟前备份并移走 `%APPDATA%\TalosMarginCall\talos-settings.json`，跑完原样放回**（窗口尺寸会被应用记住，避免历史窗口污染默认 1280×800 检查）；共 **61** 项 |
| `build/asar-check.js` | 头部/断言改 v0.3：`mc-topnav`、10 组 `data-nav`、16 个 `#mc-page-*`、16 脚本且逐个在 asar、`#mc-ver` 0.3.0；壳文件按 asar 根路径校正为 `main.js` / `preload.js` / `package.json`（version 0.3.0）；docs ≥13 且 `app/docs/v0.3-guide.md` 存在；共 **26** 项 |
| `docs/theme-notes.md` | §13.5/§13.8（P3）修正：旧白底令牌换成 v0.3 暖纸实际值（`--mc-bg #f3f0e6` 等）；更正「应用内暂无主题切换 JS」为已有的 `html[data-theme]` + `MCUI.setTheme/themeGet`（`ui.js:1081/1091`，持久化 `mc.talos.theme`） |
| `docs/pack-notes.md` | 本文件末尾追加本节 |

### 3. 载荷

- 源：`D:\EndfieldMC\app` **37 个文件 / 2,526,018 B**；`D:\EndfieldMC\docs` **13 个 md**：`content-notes`、`endfield-arch`、`mc-company-research`、`mc-extract`、`pack-notes`、`qa-report`、`release-notes-0.1.0`、`theme-notes`、`v0.2-audit`、`v0.2-guide`、`v0.2-plan`、`v0.2-team`、`v0.3-guide`（较 v0.2 新增 `mc-company-research.md` 与 `v0.3-guide.md`）。
- `build.ps1` 全量同步到 `desktop\app\` 与 `android\app\src\main\assets\www\`，复制 docs 前清旧 md；`main.js`/`preload.js`/`package.json` 等壳文件留在 `desktop\` 根（asar 根）；`test/`、临时脚本不进包。
- `index.html` **22,058 B**，SHA256 `6e2933bb103963c2839a9af7451b7ccef33fc741641f77c1fe5fb6ba5432f320`：`#mc-topnav` 10 组 `data-nav`、16 个 `#mc-page-*`、16 个 `<script>` 标签（`rng/hash/data/events/market/trade/finance/insurance/supply/score/engine/terminal-fx/chart/ui/pages/app.js`），`#mc-ver` 文本 0.3.0。
- `app/js/chart.js` **64,045 B**（K 线 v2：5 周期、自适应/全幅 y 轴、MA、十字线、markers、pulse）。
- `docs/qa-report.md`：**55,319 B**（含 v0.3.0 终验 ALL GREEN：engine 426、chart-helper 114、mc-ui 285、ui.html 31/31、独立探针 53+41）。

### 4. 产物

| 文件 | 说明 |
|---|---|
| `release\BAKER-TALOS-0.3.0.apk` | Android release（自签 keystore，内嵌 assets/www） |
| `release\TalosTerminal-Setup-0.3.0.exe` | Windows NSIS 安装版（x64） |
| `release\TalosTerminal-Portable-0.3.0.exe` | Windows 便携版（x64） |
| `release\SHA256-0.3.0.txt` | 上表三件套的 `SHA256  字节数  文件名`（UTF-8 无 BOM，3 行 + 注释头） |

最终字节数与 SHA256 **以 `release\SHA256-0.3.0.txt` 为准**（不在正文写死，避免循环引用）。v0.1.0-exp 与 v0.2.0 的三件套及对应 SHA 清单仍保留在同一 `release\` 目录，未删除。

### 5. 自检（最终构建实测）

- `build.ps1` 全流程通过；`build\verify.ps1` 汇总 **PASS 61/61**（约 13 秒），末行「全部通过。」。
- `aapt2 dump badging release\BAKER-TALOS-0.3.0.apk`：`package: name='com.meridian.talos' versionCode='3001' versionName='0.3.0' ...`；`sdkVersion:'24'`；`targetSdkVersion:'34'`；`application-label:'MARGIN CALL · TALOS'`。
- APK zip：`assets/www/index.html` 含 `MARGIN CALL` / `TALOS` / `mc-topnav`；10 组 `data-nav`、16 个 `#mc-page-*`、16 个脚本标签；`assets/www/js/chart.js` 存在；`assets/www/docs/*.md` **13 个**（含 `v0.3-guide.md`、`qa-report.md`、`pack-notes.md`）；`index.html` SHA256 与源一致（见上）；`docs/qa-report.md` 同尺寸 55,319 B；无 `sw.js`。
- `asar-check.js` **26/26**：`app/index.html`、16 脚本、10 组 topnav、16 个 `#mc-page-*`、`main.js`/`preload.js`/`package.json`（version 0.3.0）、docs 13、`qa-report.md` 55,319 B；`app.asar` 内 `index.html` SHA256 与源、APK 三处一致。
- Portable 冒烟（`TALOS_SMOKE=1`）：`packaged=true`、electron 33.4.11 / chrome 130.0.6723.191；窗口标题 `MARGIN CALL · TALOS`，`document.title='MARGIN CALL · TALOS — D001'`；本地服务 `http://127.0.0.1:47328`；窗口 1281×800（1280×800 默认，DPI 允许取整）；topnav 10 组 / 16 个 `#mc-page-*` / 16 脚本；`appVersion=0.3.0`、运行期版本 0.3.0、`#mc-ver` 0.3.0、`saveVersion=0.1.0-exp`；`jsErrors=[]`；截图 `build\logs\smoke-portable.png`。
- 证据：`build\logs\{build-v030.out.txt, verify-v030.out.txt, apk-badging.txt, gradle.log, electron-builder.log, asar-check.json, smoke-portable.json, smoke-portable.png}` 与 `build\last-verify.json`。

### 6. 隔离与兼容

- 端口 47328-47331（Baker 用 47318-47321）；`userData` 仍 `%APPDATA%\TalosMarginCall`；localStorage 前缀不变；安装默认 `%LOCALAPPDATA%\Programs\TalosTerminal`，卸载不清存档。
- APK 内 WebView 禁网络子资源；桌面/离线版只服务本地静态文件，无 CDN。
- **包内本文件的最终性**：先写入本节（正文不写死最终哈希）→ 同步 docs → 整体重打 APK/asar；因此三件套内 `docs/pack-notes.md` 与 `docs\pack-notes.md` 完全一致，最终哈希以 `release\SHA256-0.3.0.txt` 为准。

### 7. 已知限制（0.3.0）

- 存档键前缀/导出文件名仍带 `0.1.0-exp`（刻意兼容旧档），与展示版本 0.3.0 不一致属预期。
- 未签名 exe（未知发布者提示）/ 自签 APK 不可上架；仅 x64 Windows / Android 7.0+（minSdk 24）；图标仍为占位；构建期依赖 `D:\Baker` 工具链只读；无 sw/service worker；离线。
- 窗口尺寸/全屏/置顶/无边框状态保存在 `%APPDATA%\TalosMarginCall\talos-settings.json`（应用正常行为）；verify 冒烟已做备份/还原来保证默认 1280×800 检查可重复。

### 8. 与 v0.2.0 差异摘要

- 展示版本 0.3.0；Android `versionCode 2001→3001`；产物名 0.3.0；外壳由左侧 rail 13 页改为顶栏 10 组 `data-nav` + 16 个 `#mc-page-*`（新增公司账本/股权/运营/新闻中心）；`chart.js` v2（20,406→64,045 B）；docs 11→13；`verify.ps1` 55→61 项；`asar-check.js` 18→26 项（壳文件改为 asar 根 `main.js`/`preload.js`/`package.json`）；verify 冒烟隔离已保存窗口设置；theme-notes §13.5/§13.8 旧口径修正。

---

### 9. v0.4.0 K 线系统 v3 打包记录（2026-12-15）

- 版本：展示版本 0.4.0；Android ersionCode 3001→4001、ersionName 0.4.0；desktop package.json 0.4.0 / main.js APP_VER 0.4.0；存档命名空间仍  .1.0-exp。
- 载荷变化：pp/js/kline-engine.js（KlineEngine 1.0.0 模板移植，59 KB）新增，pp/js/chart.js 重写为 MCChart v3 适配层（37 KB）；脚本 16→17（uild.ps1/erify.ps1/sar-check.js 同口径）；docs 13→14（新增 docs/v0.4-kline-v3.md）。
- 校验（原文）：chart-helper.js PASS 114 / FAIL 0；mc-engine.test.js PASS 426 / FAIL 0；mc-ui.js ALL OK 285 checks；	est/ui.html 31/31；uild/build.ps1 退出 0，erify.ps1 PASS 63/63（APK badging ersionCode='4001' / ersionName='0.4.0'；asar 17 脚本 + kline-engine.js；Portable 冒烟起窗；零权限；无 sw.js）。
- 产物：elease\BAKER-TALOS-0.4.0.apk（3,090,442 B）、elease\TalosTerminal-Setup-0.4.0.exe（83,760,467 B）、elease\TalosTerminal-Portable-0.4.0.exe（83,540,635 B）、elease\SHA256-0.4.0.txt（三行哈希）。哈希见该文件（先落本文再重打，避免包内外不一致）。
- 已知限制：K 线 v3 的自适应/全幅只切视图宽窄，不切 y 轴算法（模板 y 轴始终可见区自适应）；视图缩放/平移切周期或换标的复位；模板 createPanel 未使用；高 DPI 下内存随窗口尺寸增长。
