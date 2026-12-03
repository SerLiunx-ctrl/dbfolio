import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);

function run(program, parameters) {
  const result = spawnSync(program, parameters, { cwd: root, stdio: 'inherit' });
  if (result.error) throw new Error(`无法运行 ${program}`, { cause: result.error });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (process.platform === 'win32') {
  run('powershell', ['-ExecutionPolicy', 'Bypass', '-File', 'scripts/build-app.ps1', ...args]);
} else if (process.platform === 'darwin') {
  if (args.length) throw new Error('macOS 交叉打包入口不接收 Windows PowerShell 参数。');
  run('npm', ['run', 'tauri', 'build', '--', '--runner', 'cargo-xwin', '--target', 'x86_64-pc-windows-msvc',
    '--features', 'custom-protocol', '--bundles', 'nsis', '--', '--locked']);
  run('python3', ['scripts/package-windows-cross.py']);
} else {
  throw new Error('请在 Windows x64 或配置了 Windows 交叉工具链的 Mac 上打包。');
}
