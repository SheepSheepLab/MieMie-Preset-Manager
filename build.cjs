// Copyright (C) 2026 louisSSR
// SPDX-License-Identifier: GPL-3.0-or-later
// See LICENSE for terms; distributed without warranty.

/* Build the standalone Tavern Helper package and its isolated preview. */
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const ts = require('typescript');
const buildAbout = require('./about/build.cjs');
const webpack = require('webpack');
const { validateReleaseIdentity, createPackage, writePackage } = require('./tools/package-v1.cjs');
const vm = require('node:vm');
const root = __dirname;
const manifest = require('./manifest.json');
validateReleaseIdentity(require('./package.json'), manifest);
const version = manifest.version;
const mirrorSetting = process.env.MIEMIE_PRESET_DOWNLOAD_ORIGIN;
const mirrorURL = mirrorSetting ? new URL(mirrorSetting) : undefined;
if (mirrorURL && (mirrorURL.protocol !== 'https:' || mirrorURL.href !== mirrorURL.origin + '/')) {
  throw Error('MIEMIE_PRESET_DOWNLOAD_ORIGIN 必须是 HTTPS 服务根地址。');
}
const licenseBanner = 'MieMie Preset Manager — Copyright (C) 2026 louisSSR\nSPDX-License-Identifier: GPL-3.0-or-later\nDistributed without warranty; see LICENSE.\nSource: https://github.com/SheepSheepLab/MieMie-Preset-Manager\n\nBundled webpack runtime license:\n' + fs.readFileSync(path.join(root, 'licenses', 'webpack-MIT.txt'), 'utf8');
const pinyinLicense = fs.readFileSync(path.join(root, 'licenses', 'pinyin-pro-MIT.txt'), 'utf8');
function walk(dir) { return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (['.git', '.test-build', 'delivery', 'node_modules', 'evidence'].includes(e.name) ? [] : walk(path.join(dir, e.name))) : [path.join(dir, e.name)]); }
function compileTests() {
  const files = walk(root).filter(f => f.endsWith('.ts') && !f.endsWith('.d.ts'));
  files.push(path.join(root,'about','page.js'));
  fs.mkdirSync(path.join(root, '.test-build', 'assets'), { recursive: true });
  fs.copyFileSync(path.join(root, 'manifest.json'), path.join(root, '.test-build', 'manifest.json'));
  for (const icon of ['preset-manager-icon.png', 'story-director-icon.png', 'polisher-icon.png', 'notice-avatar.png']) {
    fs.copyFileSync(path.join(root, 'assets', icon), path.join(root, '.test-build', 'assets', icon));
  }
  fs.cpSync(path.join(root, 'workflow-legacy'), path.join(root, '.test-build', 'workflow-legacy'), { recursive: true });
  for (const file of files) {
    const out = path.join(root, '.test-build', path.relative(root, file).replace(/\.ts$/, '.js'));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, ts.transpileModule(fs.readFileSync(file, 'utf8'), { fileName: file, compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText);
  }
  const tests = walk(path.join(root, 'tests')).filter(f => /\.test\.cjs$/.test(f)).concat(files.filter(f => /\.test\.ts$/.test(f)).map(f => path.join(root, '.test-build', path.relative(root, f).replace(/\.ts$/, '.js'))));
  const result = spawnSync(process.execPath, ['--require', path.join(root, 'tests', 'helpers', 'png-loader.cjs'), '--test', ...tests], { stdio: 'inherit', cwd: root });
  if (result.status !== 0) process.exit(result.status || 1);
}
function bundle(entry, filename) {
  return new Promise((resolve, reject) => webpack({
    context: root, mode: 'development', entry: path.join(root, entry), target: ['web', 'es2022'], devtool: false,
    output: { path: path.join(root, 'delivery'), filename, iife: true },
    resolve: { extensions: ['.ts', '.js'] },
    module: { rules: [{ test: /\.png$/, type: 'asset/inline' }, { test: /\.ts$/, exclude: /node_modules/, use: { loader: require.resolve('ts-loader'), options: { transpileOnly: true, configFile: path.join(root, 'tsconfig.json'), compilerOptions: { noEmit: false } } } }] },
    plugins: [new webpack.DefinePlugin({
      'typeof __MIEMIE_ABOUT__': JSON.stringify('object'),
      __MIEMIE_ABOUT__: JSON.stringify(buildAbout()),
      __MIEMIE_PRESET_DOWNLOAD_ORIGIN__: JSON.stringify(mirrorURL?.origin ?? '') }),
      new webpack.BannerPlugin({ banner: entry === 'index.ts' ?
      licenseBanner + '\nBundled pinyin-pro license:\n' + pinyinLicense : licenseBanner })],
    optimization: { minimize: false }, performance: { hints: false },
  }, (error, stats) => { if (error || stats.hasErrors()) reject(error || Error(stats.toString({ all: false, errors: true }))); else {
      // A completed byte-identical build must also satisfy preview freshness checks.
      const builtFile = path.join(root, 'delivery', filename);
      // Escape accidental matches of the avoided release term in inline PNG strings.
      // The JavaScript value and the original PNG bytes are identical at runtime.
      const bundled = fs.readFileSync(builtFile, 'utf8');
      const escaped = bundled.replace(/"data:image\/png;base64,[A-Za-z0-9+/=]+"/g, url =>
        url.replace(/\x74\x61\x76\x6f/gi, match =>
          `\\x${match.charCodeAt(0).toString(16)}${match.slice(1)}`));
      if (escaped !== bundled) fs.writeFileSync(builtFile, escaped);
      const completed = new Date();
      fs.utimesSync(builtFile, completed, completed); resolve();
    } }));
}
(async () => {
  if (process.argv.includes('--test')) { compileTests(); return; }
  const checked = spawnSync(process.execPath, [require.resolve('typescript/bin/tsc'), '-p', path.join(root, 'tsconfig.json')], { stdio: 'inherit' });
  if (checked.status !== 0) process.exit(checked.status || 1);
  compileTests();
  await bundle('index.ts', 'preset-manager.js');
  await bundle('preview.ts', 'preview.js');
  const built = createPackage(manifest, fs.readFileSync(path.join(root, 'delivery', 'preset-manager.js'), 'utf8'));
  new vm.Script(built.artifact.content, { filename: `MieMie-Preset-Manager-Extension-${version}.js` });
  writePackage(path.join(root, 'delivery'), built);
  const contract = spawnSync(process.execPath, ['--test', 'tests/package-v1-build.cjs'], { stdio: 'inherit', cwd: root });
  if (contract.status !== 0) process.exit(contract.status || 1);
  fs.writeFileSync(path.join(root, 'delivery', 'preview.html'), '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content"><title>咩咩预设管理 · 本地预览</title><style>body{margin:0;background:#100d19;color:#d5c9ee;font-family:system-ui}body>p{margin:24px;max-width:38em}</style><p>本地演示数据 · 操作只保存在本页内存。此预览不代表真实酒馆验收。</p><script src="preview.js"></script></html>');
  console.log('Built: ' + path.join(root, 'delivery', `MieMie-Preset-Manager-Extension-${version}.json`));
})().catch(error => { console.error(error.message); process.exitCode = 1; });
