const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const fixtureUrl = 'http://127.0.0.1:1425/tests/fixtures/history-layout.html';

async function verifyHeader(dialog) {
  const region = dialog.getByRole('region', { name: '查询历史列表' });
  const header = dialog.getByRole('columnheader', { name: 'SQL 摘要' });
  const scrollArea = await region.evaluate(element => {
    const { top } = element.getBoundingClientRect();
    element.scrollTop = 288;
    return { headerTop: top + element.clientTop, scrollTop: element.scrollTop };
  });
  assert.ok(scrollArea.scrollTop >= 200, '足够多的历史行已滚过表头');

  const state = await header.evaluate(element => {
    const rect = element.getBoundingClientRect();
    const heading = element.closest('thead');
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    context.fillStyle = 'transparent';
    context.fillStyle = getComputedStyle(heading).backgroundColor;
    context.fillRect(0, 0, 1, 1);
    const hit = document.elementFromPoint(rect.left + 10, rect.top + rect.height / 2);
    const overRow = [...heading.nextElementSibling.rows].some(row => {
      const bounds = row.getBoundingClientRect();
      return bounds.top < rect.bottom && bounds.bottom > rect.top;
    });
    return {
      top: rect.top,
      alpha: context.getImageData(0, 0, 1, 1).data[3],
      hitHeader: Boolean(hit && element.contains(hit)),
      overRow,
    };
  });
  assert.ok(Math.abs(state.top - scrollArea.headerTop) < 2, '滚动时表头贴住列表顶边');
  assert.ok(state.overRow, '测试确实有数据行滚到表头下方');
  assert.equal(state.alpha, 255, '表头底色应完全遮盖下面的数据行');
  assert.equal(state.hitHeader, true, '重叠区域的表头位于最上层');
}

async function verifyAlignment(dialog) {
  const pagination = dialog.getByRole('group', { name: '查询历史分页' });
  const controls = [
    pagination.getByRole('button', { name: '上一页', exact: true }),
    pagination.getByText(/^第 \d+ 页$/),
    pagination.getByRole('button', { name: '下一页', exact: true }),
  ];
  const boxes = await Promise.all(controls.map(control => control.boundingBox()));
  assert.ok(boxes.every(Boolean), '上一页、页码和下一页都可见');
  const centers = boxes.map(box => box.y + box.height / 2);
  assert.ok(Math.max(...centers) - Math.min(...centers) <= 1, '页码与翻页按钮在同一竖直中心');
  assert.ok(boxes.every((box, index) => index === 0 || box.x >= boxes[index - 1].x + boxes[index - 1].width),
    '上一页、页码和下一页彼此留有空间');
}

async function verifyPage(browser, { theme, viewport, density, changePage }) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    await page.goto(fixtureUrl + '?theme=' + theme + '&density=' + density);
    const dialog = page.getByRole('dialog', { name: '查询历史中心' });
    const history = dialog.getByRole('region', { name: '查询历史列表' });
    const previous = dialog.getByRole('button', { name: '上一页', exact: true });
    const next = dialog.getByRole('button', { name: '下一页', exact: true });
    await history.getByText('SELECT 1 AS demo_value', { exact: true }).waitFor();
    assert.equal(await previous.isDisabled(), true);
    assert.equal(await next.isEnabled(), true);
    await verifyHeader(dialog);
    await verifyAlignment(dialog);
    await dialog.screenshot({ path: '.qa/tests/ui/history-layout-' + theme + '.png', animations: 'disabled' });

    if (changePage) {
      await next.click();
      await history.getByText('SELECT 101 AS demo_value', { exact: true }).waitFor();
      await dialog.getByText('第 2 页', { exact: true }).waitFor();
      assert.equal(await previous.isEnabled(), true);
      assert.equal(await next.isDisabled(), true);
      await verifyAlignment(dialog);
      await previous.click();
      await history.getByText('SELECT 1 AS demo_value', { exact: true }).waitFor();
      await dialog.getByText('第 1 页', { exact: true }).waitFor();
      assert.equal(await previous.isDisabled(), true);
    }

    await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
    console.log('PASS ' + theme + ' / ' + density + ' 查询历史表头覆盖、分页对齐和关闭');
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge', headless: true });
  try {
    await verifyPage(browser, { theme: 'light', density: 'compact', viewport: { width: 1440, height: 850 }, changePage: true });
    await verifyPage(browser, { theme: 'dark', density: 'comfortable', viewport: { width: 1080, height: 720 } });
    await verifyPage(browser, { theme: 'oled', density: 'compact', viewport: { width: 760, height: 680 }, changePage: true });
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
