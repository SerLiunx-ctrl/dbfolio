const assert = require('node:assert/strict');

(async () => {
  const { compareReleaseVersions, releaseAssets } = await import('../../scripts/release.mjs');
  const version = '1.0.0-alpha.84';
  const prefix = `DBFolio_${version}`;
  const assets = releaseAssets(version, ['arm64']);
  assert.deepEqual(assets.packages, [
    { platform: 'windows-x86_64', name: `${prefix}_windows_x64_setup.exe` },
    { platform: 'windows-x86_64-portable', name: `${prefix}_windows_x64_portable.zip` },
    { platform: 'darwin-aarch64', name: `${prefix}_macos_arm64_update.app.tar.gz` },
  ]);
  assert.equal(assets.names.length, 15);
  assert(assets.names.includes(`${prefix}_macos_arm64_update.app.tar.gz.sig`));
  assert(assets.names.includes('release-metadata.json.sig'));
  const both = releaseAssets(version, ['x64', 'arm64']);
  assert.deepEqual(both, releaseAssets(version, ['arm64', 'x64']));
  assert.equal(both.names.length, 22);
  assert.equal(both.packages.at(-1).platform, 'darwin-x86_64');
  assert.throws(() => releaseAssets(version, ['arm64', 'arm64']));
  assert.throws(() => releaseAssets(version, ['../arm64']));
  assert.throws(() => releaseAssets('../1.0.0', ['arm64']));
  assert.equal(compareReleaseVersions('1.0.0-alpha.9', '1.0.0-alpha.10'), -1);
  assert.equal(compareReleaseVersions('1.0.0-beta.1', '1.0.0-alpha.84'), 1);
  assert.equal(compareReleaseVersions('1.0.0', '1.0.0-beta.9'), 1);
  assert.equal(compareReleaseVersions(version, version), 0);
  console.log('双平台目标、固定资产及更新版本排序通过。');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
