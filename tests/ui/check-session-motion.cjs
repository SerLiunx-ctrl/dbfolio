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
