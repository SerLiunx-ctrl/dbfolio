const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const base = process.env.DBFOLIO_UI_URL || 'http://127.0.0.1:1425';
const scenarios = [
  { fixture: 'column-flags', row: 'n', item: '复制字段名' },
  { fixture: 'index-actions', row: 'idx_name', item: '复制索引名称' },
];

async function verify(browser, scenario, height, deviceScaleFactor) {
  const viewport = { width: 960, height };
  const page = await browser.newPage({ viewport, deviceScaleFactor });
  try {
    await page.goto(base + '/tests/fixtures/' + scenario.fixture + '.html');
    const row = page.getByText(scenario.row, { exact: true }).first();
    await row.waitFor();
    // 非 App 夹具也需使用带主题变量的菜单 Portal，否则没有准确的边框尺寸。
    await page.evaluate(() => {
      const host = document.createElement('div');
      host.id = 'dw-overlay-root';
      document.querySelector('.fui-FluentProvider').append(host);
    });
    await row.evaluate((element, { width, height }) => element.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, button: 2, clientX: width - 9, clientY: height - 9,
    })), viewport);
    await page.getByRole('menuitem', { name: scenario.item, exact: true }).waitFor();
    const menu = page.locator('.dw-context-menu-surface');
    const bounds = await menu.boundingBox();
    assert.ok(bounds && bounds.x >= 0 && bounds.y >= 0 &&
      bounds.x + bounds.width <= viewport.width && bounds.y + bounds.height <= viewport.height,
      scenario.fixture + ' menu extends outside viewport');

    const metrics = await menu.evaluate(node => ({
      overflowX: node.scrollWidth - node.clientWidth,
      overflowY: node.scrollHeight - node.clientHeight,
      dividerOverflows: [...node.querySelectorAll('.fui-MenuDivider')].some(divider => {
        const rect = divider.getBoundingClientRect();
        const list = divider.parentElement.getBoundingClientRect();
        return rect.left < list.left || rect.right > list.right;
      }),
    }));
    assert.equal(metrics.overflowX, 0, scenario.fixture + ' has horizontal overflow');
    assert.equal(metrics.dividerOverflows, false, scenario.fixture + ' divider exceeds menu list');
    if (height < 300) {
      assert.ok(metrics.overflowY > 0, scenario.fixture + ' should scroll in a short viewport');
      await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await page.mouse.wheel(0, 200);
      await page.waitForFunction(() => document.querySelector('.dw-context-menu-surface').scrollTop > 0);
    } else {
      assert.equal(metrics.overflowY, 0, scenario.fixture + ' should fit without scrolling');
    }
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({
    channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge',
    headless: true,
    ignoreDefaultArgs: ['--hide-scrollbars'],
  });
  try {
    for (const scenario of scenarios) {
      await verify(browser, scenario, 700, 1);
      await verify(browser, scenario, 176, 1.5);
    }
    console.log('通过：结构与索引菜单没有横向滚动，低窗口保留纵向滚动，右下角定位正常。');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
