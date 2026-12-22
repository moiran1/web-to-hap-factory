import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const templateDir = path.join(rootDir, 'hap-template');
const workDir = path.join(rootDir, 'build-work');

function fail(msg) {
  console.error(`[prepare] ERROR: ${msg}`);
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

function escapeJsonStringValue(value) {
  return JSON.stringify(String(value)).slice(1, -1);
}

// 1. 解析目标网页项目目录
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

// 2. 读取项目默认配置并合并手动传入环境变量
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
  fail(
    `bundleName "${rawBundle}" 不符合鸿蒙规范：` +
    `需至少 3 段点分（如 com.webhap.decisionwheel），每段以英文字母开头，仅含字母/数字/下划线，总长 7~128`
  );
}

// 3. 干净重建 build-work/
fs.rmSync(workDir, { recursive: true, force: true });
copyDirRecursive(templateDir, workDir);

// 4. 复制网页文件到 rawfile/（排除 app.json、icon.png 与隐藏文件）
const rawfileDir = path.join(workDir, 'entry', 'src', 'main', 'resources', 'rawfile');
fs.rmSync(rawfileDir, { recursive: true, force: true });
fs.mkdirSync(rawfileDir, { recursive: true });
copyDirRecursive(appSourceDir, rawfileDir, (_srcPath, entry) => {
  if (entry.name.startsWith('.')) return false;
  if (entry.isFile() && (entry.name === 'app.json' || entry.name === 'icon.png')) return false;
  return true;
});

// 5. 若项目自带 icon.png，覆盖模板默认图标
const customIcon = path.join(appSourceDir, 'icon.png');
if (fs.existsSync(customIcon)) {
  const iconTargets = [
    'AppScope/resources/base/media/app_icon.png',
    'entry/src/main/resources/base/media/icon.png',
    'entry/src/main/resources/base/media/startIcon.png'
  ];
  for (const rel of iconTargets) {
    const dst = path.join(workDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(customIcon, dst);
  }
}

// 6. 替换占位符（JSON 字符串值自动转义防破坏结构）
const replacements = {
  '{{APP_NAME}}': escapeJsonStringValue(appName),
  '{{BUNDLE_NAME}}': escapeJsonStringValue(rawBundle),
  '{{VERSION_NAME}}': escapeJsonStringValue(versionName),
  '{{VERSION_CODE}}': String(versionCode)
};

const placeholderFiles = [
  'AppScope/app.json5',
  'AppScope/resources/base/element/string.json',
  'entry/src/main/resources/base/element/string.json',
  'entry/src/main/resources/zh_CN/element/string.json'
];

for (const rel of placeholderFiles) {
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

// 7. 输出构建元信息供 CI 使用
const safeSlug = appDirName.replace(/[^a-zA-Z0-9_-]/g, '-');
const safeVer = versionName.replace(/[^a-zA-Z0-9._-]/g, '-');
const hapFilename = `${safeSlug}-v${safeVer}-unsigned.hap`;
const releaseTag = `${safeSlug}-v${safeVer}`;
const metaLines = [
  `APP_DIR=${appDirName}`,
  `APP_NAME=${JSON.stringify(appName)}`,
  `BUNDLE_NAME=${rawBundle}`,
  `VERSION_NAME=${versionName}`,
  `VERSION_CODE=${versionCode}`,
  `HAP_FILENAME=${hapFilename}`,
  `RELEASE_TAG=${releaseTag}`
];
fs.writeFileSync(path.join(workDir, '.build-meta.env'), metaLines.join('\n') + '\n', 'utf8');

console.log('[prepare] 构建工作区已就绪:');
console.log(`  - 项目目录: apps/${appDirName}`);
console.log(`  - App 名称: ${appName}`);
console.log(`  - 包名 (bundleName): ${rawBundle}`);
console.log(`  - 版本: ${versionName} (${versionCode})`);
console.log(`  - 目标产物: dist/${hapFilename}`);
console.log(`  - 图标来源: ${fs.existsSync(customIcon) ? `apps/${appDirName}/icon.png` : '模板默认图标'}`);
