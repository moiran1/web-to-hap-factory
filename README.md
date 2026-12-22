# 通用网页转鸿蒙 HAP 打包工厂（GitHub Actions / CNB）

零电脑、免装 DevEco Studio！把纯前端网页放进 `apps/` 目录，推送到 **GitHub**（或备选的 **CNB `cnb.cool`**），在网页上点一下按钮填好 **App 名称 / 包名 / 版本号**，就能在云端自动编译出 **未签名 `.hap`**。

- 不写死 App 名称、包名、版本和图标，以后任意多个网页项目共用这同一个仓库；
- 不同项目使用不同 `bundleName`，装在同一台鸿蒙平板上**互不覆盖、数据独立保存**；
- 内置首个项目：`apps/decision-wheel`（高颜值物理决策大转盘，已同步备份迁移功能）。

---

## 方式一：GitHub Actions 云端打包（推荐）

### 第 1 步：在 GitHub 建一个空仓库
1. 登录 `https://github.com`，点右上角 `+` → **New repository**；
2. 仓库名填 `web-to-hap-factory`（公开/私有都可以），不要勾选 README/gitignore，点 **Create repository**；
3. 复制仓库地址（如 `https://github.com/你的用户名/web-to-hap-factory.git`）。

### 第 2 步：把本目录推到 GitHub
先在 GitHub 右上角头像 → **Settings → Developer settings → Personal access tokens → Tokens (classic)** 生成一个勾选了 `repo` 和 `workflow` 权限的 Token，然后执行：

```bash
cd /storage/Users/currentUser/antigravitypro/web-to-hap-factory
git init
git checkout -b main
git add .
git commit -m "init web-to-hap factory with decision-wheel"
git remote add origin https://github.com/你的用户名/web-to-hap-factory.git
git push -u origin main
```

（推送提示输密码时，粘贴刚才生成的 Token。）

### 第 3 步：网页点按钮一键产出未签名 `.hap`
1. 打开你的 GitHub 仓库 → 点顶部 **Actions**；
2. 左侧点 **Build Unsigned HAP** → 右侧点 **Run workflow**；
3. 按需填写表单（默认已填好 `decision-wheel` / `决策大转盘`）：
   - **app_dir**：`apps/` 下的项目文件夹名（默认 `decision-wheel`）
   - **app_name**：桌面显示名称（如 `决策大转盘`）
   - **bundle_name**：留空自动读取 `app.json` 或生成 `com.webhap.<目录名>`
   - **version_name**：留空默认 `1.0.0`
   - **publish_release**：默认勾选（产物直传 Releases 页，平板免解压直接下 `.hap`）
4. 等几分钟变成绿色 ✅ 后，打开仓库右侧 **Releases** 页面，直接点击下载 `decision-wheel-v1.0.0-unsigned.hap`，拿去签名就能安装！

---

## 方式二：国内 CNB (`cnb.cool`) 备选

如果你在校园网访问 GitHub 不稳定，仓库里也已经内置了 `.cnb/web_trigger.yml` 和 `.cnb.yml`：推到 `https://cnb.cool` 后点击 **「打包未签名 HAP」** 按钮即可触发同类流水线。

---

## 以后新增其他网页项目怎么操作？

1. 在 `apps/` 下新建一个目录（例如 `apps/pomodoro/`）；
2. 把你的 `index.html`、`style.css`、`app.js` 等静态资源放进去（可选再放 `app.json` 和 512×512 的 `icon.png`）；
3. `git add . && git commit -m "add pomodoro" && git push`；
4. 在 GitHub **Actions → Build Unsigned HAP → Run workflow**，把 `app_dir` 改成 `pomodoro`，填好名称和包名即可！

---

## 同步本地决策转盘网页

平时你在 [decision-wheel](file:///storage/Users/currentUser/antigravitypro/decision-wheel) 改完网页后，运行下面一条命令即可同时更新**单文件离线版** `决策大转盘.html` 和本工厂的 `apps/decision-wheel/` 副本：

```bash
node /storage/Users/currentUser/antigravitypro/web-to-hap-factory/scripts/sync-offline.mjs
```

---

## 目录结构

```text
web-to-hap-factory/
├── .github/workflows/
│   └── build-hap.yml        # GitHub Actions 云端打包工作流
├── .cnb/web_trigger.yml     # CNB 手动按钮表单（备选）
├── .cnb.yml                 # CNB 流水线（备选）
├── apps/
│   └── decision-wheel/      # 决策大转盘（已同步最新版 + 默认图标）
├── hap-template/            # 通用 HarmonyOS Stage (ArkWeb) 壳模板
└── scripts/
    ├── generate-icon.mjs    # 无依赖生成 512×512 转盘 PNG 图标
    ├── prepare.mjs          # 动态注入配置并复制网页到 rawfile/
    └── sync-offline.mjs     # 合并单文件离线版并同步到 apps/
```
