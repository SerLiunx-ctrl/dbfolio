const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const fixtureUrl = 'http://127.0.0.1:1425/tests/fixtures/app-menu.html';
const titleBar = '.dw-window-titlebar';
const topMenu = page => page.getByRole('navigation', { name: '应用菜单' });
const tools = [
  ['数据生成…', 'generation'],
  ['数据分析…', 'analysis'],
  ['AI 数据库设计', 'database-design'],
  [/^快速打开…/, 'quick-open'],
  ['历史中心', 'history'],
  ['任务中心', 'tasks'],
];

async function checkWindows(page) {
  await page.goto(fixtureUrl);
  const button = name => topMenu(page).getByRole('button', { name, exact: true });
  const item = name => page.getByRole('menuitem', { name, exact: true });
  const heading = name => page.getByRole('heading', { name, exact: true });

  await button('工具').click();
  await item('数据同步…').waitFor();
  const toolsMenu = page.getByRole('menu', { name: '工具', exact: true });
  assert.equal(await toolsMenu.getByRole('menuitem').count(), 8);
  assert.equal(await toolsMenu.locator('.fui-MenuDivider').count(), 2);
  assert(await item('数据生成…').isDisabled());
  assert(await item('MySQL 数据库对象…').isDisabled());
  await page.screenshot({ path: '.qa/menu-v143.png', animations: 'disabled' });
  await item('数据同步…').click();
  await heading('数据同步').waitFor();

  await page.evaluate(() => window.menuFixture.selectEngine('mysql'));
  for (const [name] of tools) {
    await button('工具').click();
    await page.getByRole('menuitem', { name, exact: true }).click();
    await toolsMenu.waitFor({ state: 'hidden' });
  }
  assert.deepEqual(await page.evaluate(() => window.menuFixture.toolActions), tools.map(([, action]) => action));
  await button('工具').click();
  await item('MySQL 数据库对象…').click();
  assert.deepEqual(
    await page.evaluate(() => window.menuFixture.tabs().map(tab => [tab.kind, tab.mode, tab.database])),
    [['mysqlTool', 'objects', 'sample']],
  );

  await button('文件').click();
  assert.equal(await item('MySQL 数据库对象…').count(), 0);
  await page.getByRole('menuitem', { name: '首选项' }).click();
  await heading('设置').waitFor();
  await button('文件').focus();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await heading('新建连接').waitFor();
  assert.deepEqual(await page.evaluate(() => window.menuFixture.newSessionArgs), [0]);

  await button('视图').click();
  const reopen = page.getByRole('menuitem', { name: '重新打开关闭的页签' });
  assert.equal(await reopen.getAttribute('aria-disabled'), 'true');
  await page.keyboard.press('Escape');
  await button('帮助').click();
  await item('检查更新…').click();
  assert(await page.evaluate(() => window.menuFixture.updateRequested));

  for (const name of ['最小化', '最大化', '关闭']) {
    await page.locator(titleBar).getByRole('button', { name, exact: true }).click();
  }
  const calls = await page.evaluate(() => window.menuFixture.calls.map(call => call.command));
  for (const action of ['minimize', 'toggle_maximize', 'close']) {
    assert.equal(calls.filter(command => command === 'plugin:window|' + action).length, 1);
  }
  assert(!calls.includes('sync_native_app_menu'));

  await page.setViewportSize({ width: 640, height: 400 });
  await page.goto(fixtureUrl + '?dark');
  await button('文件').click();
  await item('新建连接…').waitFor();
  await page.screenshot({ path: '.qa/menu-v143-dark.png', animations: 'disabled' });
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  console.log('Windows 窗口按钮、菜单鼠标与键盘、禁用状态及窄窗口检查通过');
}

function waitForNativeState(page, expected) {
  return page.waitForFunction(values => {
    const state = window.menuFixture?.calls.filter(call => call.command === 'sync_native_app_menu').at(-1)?.args.state;
    return state && Object.entries(values).every(([key, value]) => state[key] === value);
  }, expected);
}

async function checkMac(page) {
  await page.goto(fixtureUrl + '?macos');
  await waitForNativeState(page, {
    canImport: false,
    canManageObjects: false,
    canGenerate: false,
    canReopen: false,
    sidebarCollapsed: false,
    focusActive: false,
    settingsShortcut: true,
  });
  assert.equal(await topMenu(page).count(), 0);
  assert.equal(await page.locator(titleBar).count(), 0);

  const send = action => page.evaluate(id => window.menuFixture.emitAction(id), action);
  for (const [action, result] of [
    ['new-session', '新建连接'],
    ['settings', '设置'],
    ['sync', '数据同步'],
  ]) {
    await send(action);
    await page.getByRole('heading', { name: result, exact: true }).waitFor();
  }
  assert.deepEqual(await page.evaluate(() => window.menuFixture.newSessionArgs), [0]);

  const count = () => page.evaluate(() => window.menuFixture.settingsCount);
  assert.equal(await count(), 1);
  await page.keyboard.press('Meta+,');
  assert.equal(await count(), 1);
  const recorder = page.getByRole('textbox', { name: '快捷键录入区' });
  await recorder.focus();
  await waitForNativeState(page, { settingsShortcut: false });
  await send('settings');
  assert.equal(await count(), 1);
  await recorder.blur();
  await waitForNativeState(page, { settingsShortcut: true });
  await send('settings');
  assert.equal(await count(), 2);
  await page.evaluate(() => window.menuFixture.setSettingsShortcut('Cmd+Shift+O'));
  await waitForNativeState(page, { settingsShortcut: false });
  await page.keyboard.press('Meta+,');
  assert.equal(await count(), 2);
  await page.keyboard.press('Meta+Shift+O');
  assert.equal(await count(), 3);
  await page.evaluate(() => window.menuFixture.setSettingsShortcut('Cmd+,'));
  await waitForNativeState(page, { settingsShortcut: true });

  await send('import-sql');
  assert.deepEqual(await page.evaluate(() => window.menuFixture.tabs()), []);
  await page.evaluate(() => window.menuFixture.selectEngine('dameng'));
  await waitForNativeState(page, { canImport: true, canManageObjects: false, canGenerate: false });
  await page.evaluate(() => window.menuFixture.selectEngine('mysql'));
  await waitForNativeState(page, { canImport: true, canManageObjects: true, canGenerate: true });
  for (const [, action] of tools) await send(action);
  await page.waitForFunction(count => window.menuFixture.toolActions.length === count, tools.length);
  assert.deepEqual(await page.evaluate(() => window.menuFixture.toolActions), tools.map(([, action]) => action));
  await send('import-sql');
  await send('manage-mysql-objects');
  assert.deepEqual(
    await page.evaluate(() => window.menuFixture.tabs().map(tab => [tab.kind, tab.mode, tab.database])),
    [['mysqlTool', 'import', 'sample'], ['mysqlTool', 'objects', 'sample']],
  );
  await page.evaluate(() => window.menuFixture.selectEngine('sqlite'));
  await waitForNativeState(page, { canImport: false, canManageObjects: false, canGenerate: true });

  await send('export-sql');
  await page.waitForFunction(() => window.menuFixture.tabs().some(tab => tab.kind === 'sqlExport'));
  await page.evaluate(() => window.menuFixture.closeActiveTab());
  await waitForNativeState(page, { canReopen: true });
  await send('reopen-tab');
  await waitForNativeState(page, { canReopen: false });
  assert(await page.evaluate(() => window.menuFixture.tabs().some(tab => tab.kind === 'sqlExport')));

  await send('toggle-focus');
  await waitForNativeState(page, { focusActive: true });
  await send('toggle-sidebar');
  await waitForNativeState(page, { focusActive: false, sidebarCollapsed: false });
  await send('toggle-sidebar');
  await waitForNativeState(page, { sidebarCollapsed: true });

  for (const [action, title] of [['workspace-layouts', '工作区布局'], ['about', '关于 DBFolio']]) {
    await send(action);
    const dialog = page.getByRole('dialog', { name: title, exact: true });
    await dialog.waitFor();
    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
  }
  await page.waitForFunction(() => document.activeElement?.matches('button.dw-status-release') && document.activeElement.getAttribute('aria-label')?.startsWith('关于 DBFolio · '));

  await send('updates');
  assert(await page.evaluate(() => window.menuFixture.updateRequested));
  await send('quit');
  const windowCalls = await page.evaluate(() => window.menuFixture.calls.filter(call => call.command.startsWith('plugin:window|')));
  assert.deepEqual(
    windowCalls,
    [{ command: 'plugin:window|close', args: { label: 'main' } }],
  );
  console.log('macOS 隐藏窗口内菜单与窗口按钮、原生事件分发及动态菜单状态检查通过');
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1100, height: 500 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const params = new URLSearchParams(location.search);
      const mac = params.has('macos');
      window.isTauri = !params.has('browser');
      Object.defineProperty(navigator, 'platform', { value: mac ? 'MacIntel' : 'Win32' });
    });
    await checkWindows(page);
    await checkMac(page);
    await page.goto(fixtureUrl + '?macos&browser');
    await topMenu(page).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
