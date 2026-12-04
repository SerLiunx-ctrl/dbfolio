const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch({
    channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge',
    headless: true,
  });
  try {
    const page = await browser.newPage();
    await page.goto('http://localhost:1425/tests/fixtures/session-motion.html');
    const localFolder = page.getByRole('button', { name: /^本机/ });
    const body = page.locator('.dw-session-group-body').first();
    const height = () => body.evaluate(element => element.getBoundingClientRect().height);
    await localFolder.waitFor();
    assert.equal(await height(), 0);

    await localFolder.click();
    await page.waitForFunction(() => {
      const list = document.querySelector('.dw-session-group-body');
      return list.clientHeight > 0 && list.clientHeight < list.firstElementChild.scrollHeight;
    });
    await localFolder.click();
    await page.waitForFunction(() => document.querySelector('.dw-session-group-body').clientHeight === 0);
    assert(await body.evaluate(element => element.inert));

    await localFolder.click();
    await page.waitForFunction(() => {
      const list = document.querySelector('.dw-session-group-body');
      return list.clientHeight === list.firstElementChild.scrollHeight && list.clientHeight > 0;
    });
    await page.evaluate(() => { document.documentElement.dataset.motion = 'off'; });
    await localFolder.click();
    assert.equal(await height(), 0);
    await localFolder.click();

    const session = body.getByRole('button', { name: '演示会话 0', exact: true });
    const target = page.getByRole('button', { name: /^其他/ });
    await session.hover();
    assert.equal(await session.evaluate(element => getComputedStyle(element).cursor), 'default');
    const start = await session.boundingBox();
    const end = await target.boundingBox();
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 8 });
    await page.mouse.up();
    assert.equal(await body.getByRole('button', { name: '演示会话 0', exact: true }).count(), 1);

    // 固定操作复用右键菜单的设置，并保留原分组和当前选中的会话。
    const originalRow = body.locator('[data-session-id="0"]');
    const pinned = page.getByRole('region', { name: '固定会话', exact: true });
    const pinButton = originalRow.getByRole('button', { name: '固定会话', exact: true });
    const disconnect = originalRow.getByRole('button', { name: '断开连接', exact: true });
    const connect = body.locator('[data-session-id="2"]').getByRole('button', { name: '连接', exact: true });
    const activeSession = body.getByRole('button', { name: '演示会话 1', exact: true });
    await page.locator('#session-test-panel').evaluate(panel => { panel.style.width = '200px'; });
    await originalRow.hover();
    for (const [pin, connection] of [
      [pinButton, disconnect],
      [body.locator('[data-session-id="2"]').getByRole('button', { name: '固定会话', exact: true }), connect],
    ]) {
      const pinBox = await pin.boundingBox();
      const connectionBox = await connection.boundingBox();
      assert(pinBox && connectionBox);
      assert(pinBox.x + pinBox.width <= connectionBox.x);
      assert.equal(pinBox.y, connectionBox.y);
      const panelBox = await page.locator('#session-test-panel').boundingBox();
      assert(panelBox && connectionBox.x + connectionBox.width <= panelBox.x + panelBox.width);
    }
    await page.locator('#session-test-panel').hover({ position: { x: 0, y: 0 } });
    await pinButton.focus();
    await pinButton.press('Enter');
    await pinned.getByRole('button', { name: '演示会话 0', exact: true }).waitFor();
    assert.equal(await session.count(), 1);
    await originalRow.getByRole('button', { name: '取消固定会话', exact: true }).waitFor();
    await session.click({ button: 'right' });
    await page.getByRole('menuitem', { name: '取消固定会话', exact: true }).waitFor();
    await page.mouse.click(400, 10);
    const pinnedRow = pinned.locator('[data-session-id="0"]');
    await pinnedRow.hover();
    await pinnedRow.getByRole('button', { name: '取消固定会话', exact: true }).click();
    await pinned.waitFor({ state: 'detached' });
    await pinButton.waitFor();
    await session.click({ button: 'right' });
    await page.getByRole('menuitem', { name: '固定到顶部', exact: true }).click();
    await originalRow.hover();
    await originalRow.getByRole('button', { name: '取消固定会话', exact: true }).click();
    await pinned.waitFor({ state: 'detached' });
    assert.equal(await activeSession.getAttribute('aria-pressed'), 'true');
    assert.equal(await session.getAttribute('aria-pressed'), 'false');
    assert.equal(await originalRow.getByRole('img', { name: '在线', exact: true }).count(), 1);
    const { pinWrites, connectionCalls } = await page.evaluate(() => ({
      pinWrites: window.sessionCalls
        .filter(call => call.command === 'settings_set' && call.args?.key === 'ui_pinned_sessions')
        .map(call => JSON.parse(call.args.value)),
      connectionCalls: window.sessionCalls.filter(call => ['session_connect', 'session_disconnect'].includes(call.command)),
    }));
    assert.deepEqual(pinWrites, [['0'], [], ['0'], []]);
    assert.deepEqual(connectionCalls, []);
    await page.locator('#session-test-panel').evaluate(panel => { panel.style.width = '300px'; });
    console.log('PASS 会话行快捷固定/取消固定、分组和固定区更新、右键互通、键盘操作、窄栏位置和原连接状态。');

    await session.click({ button: 'right' });
    await page.getByRole('menuitem', { name: '移动到文件夹…' }).click();
    const dialog = page.getByRole('dialog', { name: '移动会话「演示会话 0」' });
    await dialog.getByRole('combobox', { name: '目标文件夹' }).selectOption('其他');
    await dialog.getByRole('button', { name: '移动', exact: true }).click();
    const targetGroup = target.locator('../..');
    await targetGroup.getByRole('button', { name: '演示会话 0', exact: true }).waitFor();
    assert.equal(await body.getByRole('button', { name: '演示会话 0', exact: true }).count(), 0);

    console.log('PASS 文件夹展开、反向过渡和关闭动效。会话行使用默认光标，拖动不改变分组，右键仍可移动。');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
