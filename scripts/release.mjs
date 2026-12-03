import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const repo = 'SerLiunx-ctrl/dbfolio';
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const shaPattern = /^[a-f0-9]{64}$/;
const readText = file => readFileSync(file, 'utf8');
const readJson = file => JSON.parse(readText(file));
const sha256 = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';

export function compareReleaseVersions(left, right) {
  function identifiers(value) {
    const match = versionPattern.exec(value);
    if (!match) throw new Error(`版本号格式无效 ${value}`);
    return [match.slice(1, 4), value.includes('-') ? value.slice(value.indexOf('-') + 1).split('.') : []];
  }
  const [a, preA] = identifiers(left);
  const [b, preB] = identifiers(right);
  const compare = (x, y) => x === y ? 0 : x < y ? -1 : 1;
  for (let i = 0; i < 3; i++) {
    const order = compare(BigInt(a[i]), BigInt(b[i]));
    if (order) return order;
  }
  if (!preA.length || !preB.length) return compare(!preA.length, !preB.length);
  for (let i = 0; i < Math.min(preA.length, preB.length); i++) {
    const numericA = /^\d+$/.test(preA[i]);
    const numericB = /^\d+$/.test(preB[i]);
    const order = numericA && numericB ? compare(BigInt(preA[i]), BigInt(preB[i]))
      : numericA !== numericB ? compare(!numericA, !numericB) : compare(preA[i], preB[i]);
    if (order) return order;
  }
  return compare(preA.length, preB.length);
}

export function releaseAssets(version, architectures) {
  if (!versionPattern.test(version)) throw new Error('版本号格式无效。');
  if (!architectures.length || new Set(architectures).size !== architectures.length ||
      architectures.some(arch => arch !== 'arm64' && arch !== 'x64')) {
    throw new Error('请指定一套或两套不同的 macOS 架构（arm64、x64）。');
  }
  const windows = `DBFolio_${version}_windows_x64`;
  const packages = [
    { platform: 'windows-x86_64', name: `${windows}_setup.exe` },
    { platform: 'windows-x86_64-portable', name: `${windows}_portable.zip` },
  ];
  const sums = {
    [`${windows}_setup_SHA256SUMS.txt`]: [packages[0].name],
    [`${windows}_portable_SHA256SUMS.txt`]: [packages[1].name],
  };
  const macBuilds = [];
  for (const arch of [...architectures].sort()) {
    const target = arch === 'arm64' ? 'aarch64' : 'x86_64';
    const base = `DBFolio_${version}_macos_${arch}`;
    const update = `${base}_update.app.tar.gz`;
    const build = `${base}_build-info.json`;
    packages.push({ platform: `darwin-${target}`, name: update });
    sums[`${base}_SHA256SUMS.txt`] = [
      `${base}_setup.dmg`, `${base}_app.zip`, `${base}_README.txt`, build, update, `${update}.sig`,
    ];
    macBuilds.push({ file: build, target: `${target}-apple-darwin` });
  }
  const payloads = [...new Set([...Object.keys(sums), ...Object.values(sums).flat(), ...packages.map(item => `${item.name}.sig`)])];
  return { packages, sums, macBuilds, payloads, names: [...payloads, 'release-metadata.json', 'release-metadata.json.sig'] };
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: root, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'inherit'], ...options,
  });
  if (result.error || result.status !== 0) throw new Error(`${command} 执行失败（${result.status ?? result.error?.code}）。`);
  return result.stdout;
}
const git = (...args) => run('git', args).trim();
const gh = (...args) => run('gh', args).trim();
const releaseUrl = (version, name) => `https://github.com/${repo}/releases/download/v${version}/${name}`;

function signatureVerifier() {
  const target = process.arch === 'arm64' ? 'aarch64-apple-darwin' : 'x86_64-apple-darwin';
  const executable = process.platform === 'darwin'
    ? path.join(root, 'src-tauri/target', target, 'release/bundle/macos/DBFolio.app/Contents/MacOS/dbfolio')
    : path.join(root, 'src-tauri/target/release/dbfolio.exe');
  if (!existsSync(executable)) throw new Error('请先构建本机的正式 DBFolio，用客户端公钥验签。');
  return (file, signature, portableVersion) => {
    const args = portableVersion
      ? ['--verify-portable-update', file, signature, portableVersion]
      : ['--verify-update-signature', file, signature];
    run(executable, args);
  };
}

function sign(file) {
  const key = process.env.TAURI_SIGNING_PRIVATE_KEY;
  if (!key) throw new Error('签名需要提供现有 DBFolio 更新私钥。');
  const env = { ...process.env };
  delete env.TAURI_SIGNING_PRIVATE_KEY_PATH;
  if (existsSync(key)) {
    delete env.TAURI_SIGNING_PRIVATE_KEY;
    env.TAURI_SIGNING_PRIVATE_KEY_PATH = path.resolve(key);
  }
  run(process.execPath, [path.join(root, 'node_modules/@tauri-apps/cli/tauri.js'), 'signer', 'sign', file],
    { env, stdio: 'ignore' });
}

function artifactDigest(dir, spec, version, commit) {
  const digests = Object.fromEntries(spec.payloads.map(name => [name, sha256(path.join(dir, name))]));
  for (const [file, covered] of Object.entries(spec.sums)) {
    const lines = readText(path.join(dir, file)).trimEnd().split(/\r?\n/);
    for (const name of covered) {
      const matching = lines.filter(line => line.slice(66) === name);
      if (matching.length !== 1 || matching[0].slice(64, 66) !== '  ' ||
          matching[0].slice(0, 64).toLowerCase() !== digests[name]) {
        throw new Error(`校验清单与分发文件不一致 ${name}`);
      }
    }
  }
  for (const { file, target } of spec.macBuilds) {
    const metadata = readJson(path.join(dir, file));
    if (metadata.version !== version || metadata.commit !== commit || metadata.target !== target ||
        metadata.profile !== 'release' || metadata.sourceClean !== true ||
        metadata.signing !== 'developer-id' || metadata.notarized !== true ||
        metadata.appNotarizationTicketValidated !== true || metadata.dmgNotarizationTicketValidated !== true ||
        metadata.updaterArtifactVerified !== true) {
      throw new Error(`macOS 产物须来自标签目标的干净源码，并通过 Developer ID、公证和更新包验签 ${file}`);
    }
  }
  return digests;
}

function describePackages(dir, spec, version, verify) {
  return Object.fromEntries(spec.packages.map(({ platform, name }) => {
    const file = path.join(dir, name);
    const signature = `${file}.sig`;
    verify(file, signature, platform === 'windows-x86_64-portable' ? version : undefined);
    return [platform, { url: releaseUrl(version, name), signature: readText(signature).trim(), size: statSync(file).size }];
  }));
}

function checkedIndex(dir, spec, version, commit, notes, verify) {
  const file = path.join(dir, 'release-metadata.json');
  verify(file, `${file}.sig`);
  const metadata = readJson(file);
  if (metadata.version !== version || metadata.commit !== commit ||
      !metadata.notes?.trim() || (notes !== undefined && metadata.notes.trimEnd() !== notes.trimEnd()) ||
      !Number.isFinite(Date.parse(metadata.pub_date))) {
    throw new Error('更新说明、版本或标签提交与签名元数据不一致。');
  }
  const digests = artifactDigest(dir, spec, version, commit);
  const platforms = describePackages(dir, spec, version, verify);
  if (JSON.stringify(metadata.platforms) !== JSON.stringify(platforms) ||
      JSON.stringify(metadata.assets) !== JSON.stringify(digests) ||
      !Object.values(metadata.assets).every(digest => shaPattern.test(digest))) {
    throw new Error('签名更新元数据与交付资产不一致。');
  }
  return {
    metadata,
    feed: json({
      ...metadata,
      signedMetadata: readFileSync(file).toString('base64'),
      metadataSignature: readText(`${file}.sig`).trim(),
    }),
  };
}

function replaceGeneratedFiles(staging, dir, files) {
  const backups = path.join(staging, 'previous');
  mkdirSync(backups);
  const saved = [];
  const installed = [];
  try {
    for (const name of files) {
      const previous = path.join(dir, name);
      const next = path.join(staging, name);
      if (existsSync(previous)) {
        const backup = path.join(backups, name);
        renameSync(previous, backup);
        saved.push([backup, previous]);
      }
      renameSync(next, previous);
      installed.push([previous, next]);
    }
  } catch (error) {
    for (const pair of installed.reverse()) renameSync(...pair);
    for (const pair of saved.reverse()) renameSync(...pair);
    throw error;
  }
}

function prepare({ dir, spec, version, commit, notes, channel, verify }) {
  if (!notes?.trim()) throw new Error('请用 --notes 指定最终的中英文发布说明。');
  if (git('status', '--porcelain')) throw new Error('请在待发布提交的干净工作区中准备索引。');
  const staging = mkdtempSync(path.join(dir, '.release-'));
  try {
    const windows = spec.packages.filter(item => item.platform.startsWith('windows-'));
    const output = windows.map(item => `${item.name}.sig`);
    for (const name of spec.payloads.filter(name => !output.includes(name))) {
      copyFileSync(path.join(dir, name), path.join(staging, name));
    }
    for (const item of windows) sign(path.join(staging, item.name));
    const assets = artifactDigest(staging, spec, version, commit);
    const platforms = describePackages(staging, spec, version, verify);
    const file = path.join(staging, 'release-metadata.json');
    writeFileSync(file, json({ version, commit, notes, pub_date: new Date().toISOString(), platforms, assets }));
    sign(file);
    const { feed } = checkedIndex(staging, spec, version, commit, notes, verify);
    writeFileSync(path.join(staging, `${channel}.json`), feed);
    replaceGeneratedFiles(staging, dir, [...output, 'release-metadata.json', 'release-metadata.json.sig', `${channel}.json`]);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  console.log(`已验证双平台资产并生成签名 ${channel}.json。索引待公开资产核验通过后发布。`);
}

function publish({ spec, version, commit, channel, verify }) {
  if (git('status', '--porcelain')) throw new Error('发布须在待发布提交的干净工作区中执行。');
  const tag = `v${version}`;
  const getRelease = () => JSON.parse(gh('release', 'view', tag, '--repo', repo,
    '--json', 'tagName,targetCommitish,body,isDraft,isPrerelease,assets'));
  const tagCommit = () => git('ls-remote', `https://github.com/${repo}.git`, `refs/tags/${tag}`, `refs/tags/${tag}^{}`)
    .split('\n').at(-1)?.split(/\s+/)[0];
  const validateListing = listing => {
    const assets = listing.assets.map(asset => asset.name).sort();
    if (listing.tagName !== tag || listing.isPrerelease !== (channel === 'preview') ||
        listing.targetCommitish !== commit || JSON.stringify(assets) !== JSON.stringify([...spec.names].sort()) ||
        listing.assets.some(asset => asset.size <= 0)) {
      throw new Error('GitHub Release 的标签目标、类型或双平台资产清单不匹配。');
    }
  };
  const release = getRelease();
  validateListing(release);
  const existingTag = tagCommit();
  if ((existingTag && existingTag !== commit) || (!release.isDraft && !existingTag)) {
    throw new Error('远端标签与待发布源码提交不一致。');
  }
  const staging = mkdtempSync(path.join(tmpdir(), 'dbfolio-release-'));
  try {
    run('gh', ['release', 'download', tag, '--repo', repo, '--dir', staging]);
    for (const asset of release.assets) {
      if (statSync(path.join(staging, asset.name)).size !== asset.size) throw new Error(`下载大小不一致 ${asset.name}`);
    }
    const { feed } = checkedIndex(staging, spec, version, commit, release.body, verify);
    const allDigests = Object.fromEntries(spec.names.map(name => [name, sha256(path.join(staging, name))]));
    const indexPath = `updates/${channel}.json`;
    const endpoint = `repos/${repo}/contents/${indexPath}`;
    const tip = gh('api', `repos/${repo}/git/ref/heads/master`, '--jq', '.object.sha');
    git('merge-base', '--is-ancestor', commit, tip);
    const tree = JSON.parse(gh('api', `repos/${repo}/git/trees/${tip}?recursive=1`));
    if (tree.truncated) throw new Error('无法读取现有线上索引。');
    const current = tree.tree.some(entry => entry.path === indexPath)
      ? JSON.parse(gh('api', `${endpoint}?ref=${tip}`)) : null;
    const previous = current && JSON.parse(Buffer.from(current.content, 'base64').toString('utf8'));
    const order = previous ? compareReleaseVersions(previous.version, version) : -1;
    if (order > 0 || (order === 0 && previous.signedMetadata !== JSON.parse(feed).signedMetadata)) {
      throw new Error('线上已有更新版本或同版本的其他签名元数据。');
    }
    if (release.isDraft) gh('release', 'edit', tag, '--repo', repo, '--draft=false');
    const published = getRelease();
    validateListing(published);
    if (tagCommit() !== commit || published.isDraft || published.body !== release.body) {
      throw new Error('已公开 Release 的状态、提交或正文与验收结果不一致。');
    }
    const curl = process.platform === 'win32' ? 'curl.exe' : 'curl';
    const publicFile = path.join(staging, 'public-download');
    for (const name of spec.names) {
      run(curl, ['--disable', '--fail', '--silent', '--show-error', '--location', '--proto', '=https',
        '--proto-redir', '=https', '--retry', '3', '--max-time', '180', '--output', publicFile, releaseUrl(version, name)]);
      if (sha256(publicFile) !== allDigests[name]) throw new Error(`公开下载摘要不一致 ${name}`);
    }
    if (order < 0) {
      const request = path.join(staging, 'index-request.json');
      writeFileSync(request, json({
        message: `chore: 发布 ${version} 更新索引`, branch: 'master',
        content: Buffer.from(feed).toString('base64'), ...(current ? { sha: current.sha } : {}),
      }));
      gh('api', '--method', 'PUT', endpoint, '--input', request);
    }
    console.log(`已验证 ${spec.names.length} 项公开资产，更新索引 ${indexPath} 就绪。`);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function main() {
  const [action, ...args] = process.argv.slice(2);
  if (!['prepare', 'verify', 'publish'].includes(action)) {
    throw new Error('用法 node scripts/release.mjs prepare|verify|publish [--mac-arch arm64] [--notes 文件]');
  }
  const { values } = parseArgs({ args, options: {
    'mac-arch': { type: 'string', multiple: true }, notes: { type: 'string' },
  } });
  const { version } = readJson(path.join(root, 'package.json'));
  const spec = releaseAssets(version, values['mac-arch'] ?? ['arm64']);
  const options = {
    dir: path.join(root, 'release', version), spec, version, commit: git('rev-parse', 'HEAD'),
    channel: version.includes('-') ? 'preview' : 'stable',
    notes: values.notes ? readText(path.resolve(values.notes)) : undefined,
    verify: signatureVerifier(),
  };
  if (action === 'prepare') prepare(options);
  else if (action === 'publish') publish(options);
  else {
    checkedIndex(options.dir, spec, version, options.commit, options.notes, options.verify);
    console.log('双平台资产、更新包和签名元数据验证通过。');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
