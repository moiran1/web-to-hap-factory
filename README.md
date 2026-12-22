# 通用网页转三端安装包工厂（HAP / APK / IPA）

一份纯前端网页代码（放在 `apps/<项目名>/`），通过 **GitHub Actions** 云端一键编译出：
- **HarmonyOS 未签名 `.hap`**（ArkWeb 壳，开启 `domStorageAccess` 本地持久化）
- **Android 可直接安装 `.apk`**（WebView + `WebViewAssetLoader` HTTPS 源，内置临时自签，点开即装）
- **iOS / iPadOS 未签名 `.ipa`**（WKWebView + 自定义 `app://localhost` 固定源，重签不丢存档）

---

## 一、GitHub Actions 云端一键打包（推荐）

1. 打开仓库顶部 **Actions** → 左侧点 **Build Multi-Platform (HAP / APK / IPA)** → 右侧点 **Run workflow**；
2. 填写项目参数（默认已填好 `decision-wheel` / `决策大转盘`）：
   - `app_dir`：`apps/` 下的文件夹名
   - `app_name`：桌面显示名称
   - `bundle_name`：包名 / Bundle ID（留空自动读取 `app.json` 或生成）
   - `version_name`：版本号（留空读取 `app.json`）
3. 按需勾选要编译的端：
   - `build_hap`：HarmonyOS 未签名 `.hap`（默认开，`1×` 额度）
   - `build_apk`：Android 直接可安装 `.apk`（默认开，`1×` 额度）
   - `build_ipa`：iOS / iPadOS 未签名 `.ipa`（默认关；私有仓库 macOS 按 `10×` 扣分钟，需要时再勾）
   - `publish_release`：默认勾选，产物直传 **Releases** 页免解压下载！
4. 等待变绿 ✅ 后，进入仓库 **Releases** 页面直接下载对应安装包：
   - `decision-wheel-v1.0.0-unsigned.hap`
   - `decision-wheel-v1.0.0-android.apk`
   - `decision-wheel-v1.0.0-unsigned.ipa`

### 各端安装说明
- **鸿蒙平板**：下载 `.hap` 后按你的方式签名安装。
- **安卓手机/平板**：下载 `.apk` 点开允许「安装未知应用」即可直接安装，永久有效。
- **iPhone / iPad**：下载未签名 `.ipa`，使用 Sideloadly / AltStore / SideStore / TrollStore 或个人证书签名安装（已使用固定源 `app://localhost`，7 天续签重装不丢存档）。

### Android 固定签名配置（支持以后直接覆盖升级）
在 GitHub 仓库 **Settings → Secrets and variables → Actions → New repository secret** 中添加以下 4 项（即使仓库公开也完全加密不可见）：
- `ANDROID_KEYSTORE_BASE64`（PKCS12 `.p12` / `.keystore` 文件的 Base64）
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

配置后，`build-apk` 会自动使用你的固定证书签名并打印 SHA-256 指纹；未配置时则自动回退到临时自签证书。

---

## 二、以后新增其他网页项目怎么操作？

1. 在 `apps/` 下新建文件夹（如 `apps/pomodoro/`）；
2. 放入 `index.html`、`style.css`、`app.js` 等静态资源（可选加 `app.json` 和 512×512 的 `icon.png`）；
3. 提交推送到 GitHub 后，在 Actions 页面把 `app_dir` 改成 `pomodoro`，填好名称和包名即可一键出三端包！

---

## 三、同步本地决策转盘网页

平时你在 [decision-wheel](file:///storage/Users/currentUser/antigravitypro/decision-wheel) 改完网页后，运行：

```bash
node /storage/Users/currentUser/antigravitypro/web-to-hap-factory/scripts/sync-offline.mjs
```

可同时更新**单文件离线版** `决策大转盘.html` 和本工厂的 `apps/decision-wheel/` 副本。

---

## 四、目录结构

```text
web-to-hap-factory/
├── .github/workflows/build-hap.yml   # 三端云端打包工作流
├── .cnb/ & .cnb.yml                  # 国内 CNB 备选配置（HAP）
├── apps/decision-wheel/              # 首个内置网页项目 + 图标
├── hap-template/                     # HarmonyOS Stage (ArkWeb) 模板
├── apk-template/                     # Android WebView 模板
├── ipa-template/                     # iOS / iPadOS WKWebView 模板
└── scripts/
    ├── generate-icon.mjs             # 生成 512×512 图标
    ├── prepare.mjs                   # 准备鸿蒙工程
    ├── prepare-apk.mjs               # 准备安卓工程
    ├── prepare-ipa.mjs               # 准备苹果工程
    └── sync-offline.mjs              # 同步单文件离线版与 apps/
```
