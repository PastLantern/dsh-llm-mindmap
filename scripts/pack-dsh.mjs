import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const rootPkgPath = path.join(repoRoot, 'package.json');
const rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8'));
const version = process.argv[2]?.trim() || rootPkg.version;
const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const tarCmd = process.platform === 'win32' ? 'tar.exe' : 'tar';

function runCommand(cmd, args, cwd) {
  const res = spawnSync(cmd, args, {
    cwd,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(' ')}`);
  }
}

function readTarText(tgzPath, entryPath) {
  return execFileSync(tarCmd, ['-xOf', tgzPath, entryPath], {
    encoding: 'utf8',
  });
}

function assert(cond, message) {
  if (!cond) {
    throw new Error(`[pack-dsh] 验证失败: ${message}`);
  }
}

console.log(`[pack-dsh] 1. 构建最新前端 UI (target version: ${version})...`);
runCommand(npmCmd, ['run', 'build:ui'], repoRoot);

const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-llm-mindmap-pack-'));
const outName = `${rootPkg.name}-${version}.tgz`;
const outPath = path.join(repoRoot, outName);

try {
  console.log(`[pack-dsh] 2. 暂存插件文件到 ${stageDir}...`);
  const entriesToCopy = ['lib', 'skills', 'tests', 'cordis.patch.yml', 'README.md', 'DESIGN.md'];
  for (const rel of entriesToCopy) {
    const src = path.join(repoRoot, rel);
    const dst = path.join(stageDir, rel);
    assert(fs.existsSync(src), `缺少打包源文件: ${src}`);
    fs.cpSync(src, dst, { recursive: true });
  }

  const cordisRange = rootPkg.peerDependencies?.['@deepseek-ai/cordis'] || '^4.1.0';
  const packPkg = {
    name: rootPkg.name,
    version,
    description: rootPkg.description,
    license: rootPkg.license,
    type: rootPkg.type,
    main: rootPkg.main,
    exports: rootPkg.exports,
    files: rootPkg.files,
    dsh: rootPkg.dsh,
    scripts: {
      test: 'node --test tests/plugin.test.js',
      start: 'node lib/standalone.js',
    },
    dependencies: {
      '@deepseek-ai/cordis': cordisRange,
      ...(rootPkg.dependencies || {}),
    },
    optionalDependencies: rootPkg.optionalDependencies,
    devDependencies: rootPkg.devDependencies,
    engines: rootPkg.engines,
  };

  fs.writeFileSync(path.join(stageDir, 'package.json'), `${JSON.stringify(packPkg, null, 2)}\n`, 'utf8');

  console.log('[pack-dsh] 3. 生成 DeepSeek Harness 插件归档 (.tgz)...');
  runCommand(npmCmd, ['pack'], stageDir);

  const packedTgz = path.join(stageDir, outName);
  assert(fs.existsSync(packedTgz), `npm pack 未生成预期文件: ${packedTgz}`);

  fs.copyFileSync(packedTgz, outPath);
  fs.rmSync(packedTgz, { force: true });

  console.log('[pack-dsh] 4. 执行包内结构与资源自检...');
  const tarEntriesRaw = execFileSync(tarCmd, ['-tzf', outPath], { encoding: 'utf8' });
  const tarEntries = tarEntriesRaw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const entrySet = new Set(tarEntries);

  const requiredEntries = [
    'package/package.json',
    'package/cordis.patch.yml',
    'package/lib/index.js',
    'package/lib/client.js',
    'package/lib/web-ui.js',
    'package/lib/mock-reply.js',
    'package/lib/ui/index.html',
    'package/skills/mindmap-architect/SKILL.md',
    'package/tests/plugin.test.js',
  ];
  for (const reqEntry of requiredEntries) {
    assert(entrySet.has(reqEntry), `包内缺少必要文件: ${reqEntry}`);
  }

  for (const entry of tarEntries) {
    assert(!/(?:^|\/)node_modules(?:\/|$)/.test(entry), `不应包含 node_modules: ${entry}`);
    assert(!/^package\/frontend(?:\/|$)/.test(entry), `不应包含 frontend 源码目录: ${entry}`);
    assert(!/^package\/\.llm-mindmap(?:\.bak[^/]*)?(?:\/|$)/.test(entry), `不应包含工作区数据: ${entry}`);
    assert(!/^package\/\.git(?:\/|$)/.test(entry), `不应包含 .git: ${entry}`);
    assert(!entry.endsWith('.tgz'), `不应嵌套包含 .tgz: ${entry}`);
  }

  const packagedHtml = readTarText(outPath, 'package/lib/ui/index.html');
  const packagedWebUi = readTarText(outPath, 'package/lib/web-ui.js');
  const allowedMatch = packagedWebUi.match(/const\s+allowedUiFile\s*=\s*(\/(?:\\.|[^/\r\n])+\/[a-z]*);/);
  assert(allowedMatch, '未能在 package/lib/web-ui.js 中解析 allowedUiFile 正则');
  const regexBody = allowedMatch[1].slice(1, allowedMatch[1].lastIndexOf('/'));
  const regexFlags = allowedMatch[1].slice(allowedMatch[1].lastIndexOf('/') + 1);
  const allowedUiFile = new RegExp(regexBody, regexFlags);

  const assetRefs = [...packagedHtml.matchAll(/__ROUTE_PATH__\/ui\/([^\s"'<>]+)/g)].map((m) => m[1]);
  assert(assetRefs.length > 0, 'index.html 未引用任何 __ROUTE_PATH__/ui/ 静态资源');
  for (const assetRel of assetRefs) {
    const tarAssetPath = `package/lib/ui/${assetRel}`;
    assert(entrySet.has(tarAssetPath), `index.html 引用的资源不存在于包内: ${tarAssetPath}`);
    assert(allowedUiFile.test(assetRel), `index.html 引用的资源未匹配 allowedUiFile 白名单: ${assetRel}`);
  }

  const packagedJson = JSON.parse(readTarText(outPath, 'package/package.json'));
  assert(
    typeof packagedJson.dependencies?.['@deepseek-ai/cordis'] === 'string',
    'package.json 缺少 dependencies["@deepseek-ai/cordis"]'
  );
  assert(packagedJson.peerDependencies === undefined, 'Windows 包不应残留 peerDependencies');
  assert(packagedJson.dsh?.bundle?.patch === './cordis.patch.yml', 'dsh.bundle.patch 配置异常');
  assert(Array.isArray(packagedJson.dsh?.client?.inject), 'dsh.client.inject 配置异常');

  const stat = fs.statSync(outPath);
  const sizeKb = (stat.size / 1024).toFixed(1);
  console.log(`[pack-dsh] 完成！`);
  console.log(`  输出路径: ${outPath}`);
  console.log(`  文件大小: ${stat.size} bytes (${sizeKb} KB)`);
  console.log(`  包内文件数: ${tarEntries.length}`);
} finally {
  fs.rmSync(stageDir, { recursive: true, force: true });
}
