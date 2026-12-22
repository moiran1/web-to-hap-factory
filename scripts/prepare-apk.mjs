import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const templateDir = path.join(rootDir, 'apk-template');
const workDir = path.join(rootDir, 'build-apk');

function fail(msg) {
  console.error(`[prepare-apk] ERROR: ${msg}`);
  process.exit(1);
}

function readJsonIfExists(filePath) {
  if (!fs.existsSync(filePath)) return {};
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    fail(`无法解析配置文件 ${filePath}: ${err.message}`);
  }
}

function copyDirRecursive(src, dst, filterFn = () => true) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (!filterFn(srcPath, entry)) continue;
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, dstPath, filterFn);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function validateBundleName(bundleName) {
  if (typeof bundleName !== 'string' || bundleName.length < 7 || bundleName.length > 128) {
    return false;
  }
  const parts = bundleName.split('.');
  if (parts.length < 3) return false;
  return parts.every((part) => /^[a-zA-Z][a-zA-Z0-9_]*$/.test(part));
}

function sanitizeSegment(raw) {
  const cleaned = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, '');
  if (!cleaned) return 'webapp';
  return /^[a-z]/.test(cleaned) ? cleaned : `app_${cleaned}`;
}

function computeVersionCode(versionName) {
  const parts = String(versionName || '1.0.0')
    .split('.')
    .map((n) => parseInt(n, 10));
  const major = Number.isFinite(parts[0]) && parts[0] >= 0 ? Math.min(parts[0], 99) : 1;
  const minor = Number.isFinite(parts[1]) && parts[1] >= 0 ? Math.min(parts[1], 99) : 0;
  const patch = Number.isFinite(parts[2]) && parts[2] >= 0 ? Math.min(parts[2], 999) : 0;
  return major * 1000000 + minor * 1000 + patch;
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, "\\'");
}

function escapeGradleString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

const appDirName = (process.env.APP_DIR || 'decision-wheel').trim();
if (!appDirName || appDirName.includes('..') || path.isAbsolute(appDirName)) {
  fail(`非法的 APP_DIR: "${appDirName}"`);
}
const appSourceDir = path.join(rootDir, 'apps', appDirName);
if (!fs.existsSync(appSourceDir) || !fs.statSync(appSourceDir).isDirectory()) {
  fail(`找不到网页项目目录: apps/${appDirName}`);
}
if (!fs.existsSync(path.join(appSourceDir, 'index.html'))) {
  fail(`apps/${appDirName}/ 缺少入口文件 index.html`);
}

const appMeta = readJsonIfExists(path.join(appSourceDir, 'app.json'));
const appName = (process.env.APP_NAME || '').trim() || appMeta.appName || appDirName;
const bundlePrefix = (process.env.BUNDLE_PREFIX || '').trim() || 'com.webhap';
const rawBundle = (process.env.BUNDLE_NAME || '').trim()
  || appMeta.bundleId
  || `${bundlePrefix}.${sanitizeSegment(appDirName)}`;

const envVersionName = (process.env.VERSION_NAME || '').trim();
const versionName = envVersionName || appMeta.versionName || '1.0.0';
const envVersionCode = Number((process.env.VERSION_CODE || '').trim());
const versionNameChanged = Boolean(envVersionName && appMeta.versionName && envVersionName !== appMeta.versionName);
const versionCode = Number.isInteger(envVersionCode) && envVersionCode > 0
  ? envVersionCode
  : (!versionNameChanged && Number.isInteger(appMeta.versionCode) && appMeta.versionCode > 0
      ? appMeta.versionCode
      : computeVersionCode(versionName));

if (!validateBundleName(rawBundle)) {
  fail(`bundleName "${rawBundle}" 不符合规范（至少 3 段点分，每段英文字母开头）`);
}

fs.rmSync(workDir, { recursive: true, force: true });
copyDirRecursive(templateDir, workDir);

// 复制网页文件到 assets/web/
const webAssetsDir = path.join(workDir, 'app', 'src', 'main', 'assets', 'web');
fs.mkdirSync(webAssetsDir, { recursive: true });
copyDirRecursive(appSourceDir, webAssetsDir, (_srcPath, entry) => {
  if (entry.name.startsWith('.')) return false;
  if (entry.isFile() && (entry.name === 'app.json' || entry.name === 'icon.png')) return false;
  return true;
});

// 复制图标（优先使用项目自带 icon.png，否则回退 hap-template 默认图标）
const customIcon = path.join(appSourceDir, 'icon.png');
const fallbackIcon = path.join(rootDir, 'hap-template', 'AppScope', 'resources', 'base', 'media', 'app_icon.png');
const iconSrc = fs.existsSync(customIcon) ? customIcon : fallbackIcon;
if (fs.existsSync(iconSrc)) {
  const mipmapDir = path.join(workDir, 'app', 'src', 'main', 'res', 'mipmap-xxxhdpi');
  fs.mkdirSync(mipmapDir, { recursive: true });
  fs.copyFileSync(iconSrc, path.join(mipmapDir, 'ic_launcher.png'));
  fs.copyFileSync(iconSrc, path.join(mipmapDir, 'ic_launcher_round.png'));
}

// 替换占位符
const replacements = {
  '{{APP_NAME_XML}}': escapeXml(appName),
  '{{BUNDLE_NAME}}': escapeGradleString(rawBundle),
  '{{VERSION_NAME}}': escapeGradleString(versionName),
  '{{VERSION_CODE}}': String(versionCode)
};

for (const rel of [
  'app/build.gradle',
  'app/src/main/res/values/strings.xml'
]) {
  const full = path.join(workDir, rel);
  let content = fs.readFileSync(full, 'utf8');
  for (const [token, val] of Object.entries(replacements)) {
    content = content.split(token).join(val);
  }
  if (/\{\{[A-Z0-9_]+\}\}/.test(content)) {
    fail(`文件 ${rel} 仍存在未替换的占位符`);
  }
  fs.writeFileSync(full, content, 'utf8');
}

const safeSlug = appDirName.replace(/[^a-zA-Z0-9_-]/g, '-');
const safeVer = versionName.replace(/[^a-zA-Z0-9._-]/g, '-');
const apkFilename = `${safeSlug}-v${safeVer}-android.apk`;
const releaseTag = `${safeSlug}-v${safeVer}`;
const metaLines = [
  `APP_DIR=${appDirName}`,
  `BUNDLE_NAME=${rawBundle}`,
  `VERSION_NAME=${versionName}`,
  `VERSION_CODE=${versionCode}`,
  `APK_FILENAME=${apkFilename}`,
  `RELEASE_TAG=${releaseTag}`
];
fs.writeFileSync(path.join(workDir, '.build-meta.env'), metaLines.join('\n') + '\n', 'utf8');

console.log('[prepare-apk] Android 构建工作区已就绪:');
console.log(`  - 项目目录: apps/${appDirName}`);
console.log(`  - App 名称: ${appName}`);
console.log(`  - applicationId: ${rawBundle}`);
console.log(`  - 版本: ${versionName} (${versionCode})`);
console.log(`  - 目标产物: dist/${apkFilename}`);
