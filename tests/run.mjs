import { readdirSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const groups = ['unit', 'offline', 'ui', 'integration'];
const [group = 'unit', ...rawArgs] = process.argv.slice(2);
const separator = rawArgs.indexOf('--');
const args = separator < 0 ? rawArgs : rawArgs.slice(0, separator);
const scriptArgs = separator < 0 ? [] : rawArgs.slice(separator + 1);
function fail(message) { console.error(message); process.exit(1); }
if (!groups.includes(group)) fail(`未知测试分组：${group}。可选：${groups.join(', ')}`);
const directory = path.join(root, 'tests', group);
const available = readdirSync(directory).filter(name => /^check-[\w-]+\.cjs$/.test(name)).sort();
const names = available.map(name => name.slice(6, -4));
if (separator >= 0 && (args.length !== 1 || args[0].startsWith('--'))) fail('透传脚本参数时必须只指定一个检查名称。');
if ((args.includes('--list') || args.includes('--help')) && args.length !== 1) fail('--list / --help 必须单独使用。');
if (args.includes('--list')) {
  console.log(`${group}：${names.length} 个检查\n${names.map(name => '  ' + name).join('\n')}`);
  process.exit(0);
}
if (args.includes('--help')) {
  console.log('用法：npm test [-- 名称...]；npm run test:ui -- 名称...\n用 --list 列出检查。UI 可显式 --all；集成组必须指定名称。\n单用例透传参数：npm run test:integration -- 名称 -- --prepare-only');
  process.exit(0);
}
const all = args.includes('--all');
if (all && group === 'integration') fail('集成检查必须明确指定名称，并准备该脚本要求的测试环境。');
if (all && args.length > 1) fail('--all 不能与其他参数混用。');
if (args.some(arg => arg.startsWith('--') && arg !== '--all')) fail('未知选项；使用 --help 查看用法。');
if (!args.length && (group === 'ui' || group === 'integration')) {
  fail(`请指定检查名称，或用 npm run test:${group} -- --list 查看列表。${group === 'ui' ? '全量执行需显式 --all。' : ''}`);
}
const requested = !args.length || all ? names : args.map(arg => arg.replace(/^check-/, '').replace(/\.cjs$/, ''));
for (const name of requested) if (!names.includes(name)) fail(`未知 ${group} 检查：${name}`);
const selected = [...new Set(requested)];
const timeoutMs = Number(process.env.DBFOLIO_TEST_TIMEOUT_MS || (group === 'integration' ? 900000 : group === 'ui' ? 180000 : 60000));
if (!Number.isFinite(timeoutMs) || timeoutMs < 1000) fail('DBFOLIO_TEST_TIMEOUT_MS 必须为至少 1000 的毫秒数。');
mkdirSync(path.join(root, '.qa', 'tests', group), { recursive: true });
let child;
function stopChild() {
  if (!child?.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else { try { process.kill(-child.pid, 'SIGTERM'); } catch {} }
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { stopChild(); process.exit(130); });
const results = [];
for (const name of selected) {
  console.log(`\n[${group}] ${name}`);
  const start = Date.now();
  const result = await new Promise(resolve => {
    let timedOut = false;
    child = spawn(process.execPath, [path.join(directory, `check-${name}.cjs`), ...scriptArgs], {
      cwd: root, env: process.env, stdio: 'inherit', windowsHide: true, detached: process.platform !== 'win32',
    });
    const timer = setTimeout(() => { timedOut = true; stopChild(); }, timeoutMs);
    child.once('error', error => { clearTimeout(timer); resolve({ ok: false, error: error.message }); });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ ok: code === 0 && !timedOut, error: timedOut ? `超过 ${timeoutMs} ms` : code === 0 ? null : `退出码 ${code} ${signal || ''}` });
    });
  });
  child = undefined;
  results.push({ name, ...result });
  console.log(`${result.ok ? 'PASS' : 'FAIL'} ${name} (${((Date.now() - start) / 1000).toFixed(1)}s)${result.error ? ': ' + result.error : ''}`);
}
const failures = results.filter(result => !result.ok);
console.log(`\n${group}：${results.length - failures.length}/${results.length} 通过${failures.length ? '\n失败：' + failures.map(result => result.name).join(', ') : ''}`);
process.exitCode = failures.length ? 1 : 0;
