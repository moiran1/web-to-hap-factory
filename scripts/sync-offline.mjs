import fs from 'node:fs';
import path from 'node:path';

const sourceDir = '/storage/Users/currentUser/antigravitypro/decision-wheel';
const offlineOut = path.join(sourceDir, '决策大转盘.html');
const factoryAppDir = '/storage/Users/currentUser/antigravitypro/web-to-hap-factory/apps/decision-wheel';

const html = fs.readFileSync(path.join(sourceDir, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(sourceDir, 'style.css'), 'utf8');
const js = fs.readFileSync(path.join(sourceDir, 'app.js'), 'utf8');

const cssLinkTag = '<link rel="stylesheet" href="style.css">';
const jsScriptTag = '<script src="app.js"></script>';

if (!html.includes(cssLinkTag)) {
  throw new Error(`未在 index.html 中找到 ${cssLinkTag}`);
}
if (!html.includes(jsScriptTag)) {
  throw new Error(`未在 index.html 中找到 ${jsScriptTag}`);
}

const safeCss = css.replace(/<\/style/gi, '<\\/style');
const safeJs = js.replace(/<\/script/gi, '<\\/script');

const banner = '<!-- 单文件完全离线版：无需服务器、无需开启 agy，双击/文件管理器用浏览器打开即用 -->\n';
const bundled = html
  .replace(cssLinkTag, () => `<style>\n${safeCss}\n  </style>`)
  .replace(jsScriptTag, () => `<script>\n${safeJs}\n  </script>`);

const finalHtml = bundled.startsWith('<!DOCTYPE html>')
  ? bundled.replace('<!DOCTYPE html>', `<!DOCTYPE html>\n${banner.trimEnd()}`)
  : banner + bundled;

fs.writeFileSync(offlineOut, finalHtml, 'utf8');
console.log(`已生成单文件离线版: ${offlineOut} (${Buffer.byteLength(finalHtml, 'utf8')} bytes)`);

if (fs.existsSync(factoryAppDir)) {
  for (const name of ['index.html', 'style.css', 'app.js']) {
    fs.copyFileSync(path.join(sourceDir, name), path.join(factoryAppDir, name));
  }
  console.log(`已同步最新网页文件至: ${factoryAppDir}`);
}
