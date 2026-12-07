const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const fixtureUrl = 'http://127.0.0.1:1425/tests/fixtures/connection-home.html';
const homeRegion = page => page.getByRole('region', { name: '最近会话', exact: true });
const action = (home, label) => home.getByRole('button', { name: label, exact: true });
const connectCalls = page => page.evaluate(() => window.homeFixture.calls
  .filter(call => call.command === 'session_connect')
  .map(call => call.args.id));

async function checkFirstUse(browser) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(12000);
  try {
    await page.goto(fixtureUrl + '?empty');
    const home = homeRegion(page);
    await home.getByText('还没有已保存的连接', { exact: true }).waitFor();
    await home.getByRole('heading', { name: '最近会话', exact: true }).waitFor();
    assert.equal(await home.locator('.dw-connection-home-header svg').count(), 1, '标题区只有新建连接按钮的图标');
    await action(home, '数据分析').click();
    const analysis = page.getByRole('dialog', { name: '数据分析与图表' });
    await analysis.getByRole('button', { name: '关闭', exact: true }).click();
    await action(home, 'AI 数据库设计').click();
    await page.getByRole('region', { name: 'AI 数据库设计工作台' }).waitFor();
    assert.equal(await home.count(), 0);
    await page.getByRole('button', { name: '关闭页签', exact: true }).click();
    await action(home, '新建连接').press('Enter');
    const dialog = page.getByRole('dialog', { name: '新建会话', exact: true });
    await dialog.getByPlaceholder('例如：本地 MySQL').fill('新测试连接');
    await dialog.getByRole('button', { name: '保存', exact: true }).click();
    await dialog.waitFor({ state: 'hidden' });
    await action(home, '查看全部会话').click();
    await action(home, '连接 新测试连接').waitFor();
    assert.deepEqual(await connectCalls(page), []);
    assert.deepEqual(await page.evaluate(() => window.homeFixture.savedRecent()), []);
  } finally {
    await page.close();
  }
}

async function checkSavedConnections(browser) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(12000);
  try {
    await page.goto(fixtureUrl);
    const home = homeRegion(page);
    const recent = home.getByRole('tab', { name: '最近使用', exact: true });
    const all = home.getByRole('tab', { name: '全部会话', exact: true });
    const search = home.getByRole('searchbox', { name: '搜索会话' });
    await action(home, '连接 固定且最近').waitFor();
    assert.equal(await recent.getAttribute('aria-selected'), 'true');
    assert.equal(await action(home, '连接 固定且最近').count(), 1);
    assert.equal(await action(home, '连接 实验会话 8').count(), 0);
    assert.equal(await home.getByText('生产', { exact: true }).count(), 1);
    assert.deepEqual(await connectCalls(page), []);
    await home.screenshot({ path: '.qa/tests/ui/connection-home-light.png', animations: 'disabled' });

    await action(home, '打开 报表实验库').press('Enter');
    await page.waitForFunction(() => window.homeFixture.activeSession() === 'online'
      && window.homeFixture.savedRecent()[0] === 'online');
    assert.deepEqual(await connectCalls(page), []);

    await all.click();
    const folders = home.getByRole('combobox', { name: '会话文件夹', exact: true });
    const sort = home.getByRole('combobox', { name: /排序/ });
    const names = () => home.getByRole('list', { name: '全部会话', exact: true })
      .locator('.dw-connection-home-name').allTextContents();
    const selectSort = async label => {
      const option = sort.locator('option').filter({ hasText: label });
      const value = await option.getAttribute('value');
      assert.ok(value);
      await sort.selectOption(value);
      return value;
    };
    await sort.waitFor();
    assert.match(await sort.locator('option:checked').textContent(), /最近使用/);
    assert.deepEqual((await names()).slice(0, 3), ['报表实验库', '固定且最近', '实验会话 3']);
    assert.equal(await action(home, '连接 实验会话 8').count(), 1, '全部会话仍包含最近六条之外的记录');
    await selectSort(/名称.*升序/);
    assert.deepEqual((await names()).filter(name => name.startsWith('实验会话 ')), [3, 4, 5, 6, 7, 8].map(n => '实验会话 ' + n));
    const descending = await selectSort(/名称.*降序/);
    assert.deepEqual((await names()).filter(name => name.startsWith('实验会话 ')), [8, 7, 6, 5, 4, 3].map(n => '实验会话 ' + n));
    await selectSort(/按文件夹/);
    const groupedNames = await names();
    assert.deepEqual(groupedNames.slice(0, 2).sort(), ['固定且最近', '长期固定'].sort());
    assert.equal(groupedNames[2], '报表实验库', '子文件夹排在父文件夹之后，未分组在末尾');
    await folders.selectOption({ label: '项目' });
    await action(home, '打开 报表实验库').waitFor();
    assert.equal(await action(home, '连接 待连接库').count(), 0);
    await folders.selectOption({ label: '项目 / 报表' });
    assert.equal(await action(home, '连接 固定且最近').count(), 0);
    await folders.selectOption({ label: '全部文件夹' });
    await sort.selectOption(descending);
    await search.fill('postgresql');
    await action(home, '打开 报表实验库').waitFor();
    await search.fill('不存在的会话');
    await home.getByText('没有符合条件的会话', { exact: true }).waitFor();
    await search.fill('recovery.example.test');
    await action(home, '连接 待连接库').click();
    const retry = action(home, '重试连接 待连接库');
    await retry.waitFor();
    assert.deepEqual(await connectCalls(page), ['retry']);
    assert.equal(await page.evaluate(() => window.homeFixture.savedRecent().includes('retry')), false);
    await retry.press('Space');
    await action(home, '打开 待连接库').waitFor();
    await page.waitForFunction(() => window.homeFixture.savedRecent()[0] === 'retry');
    assert.deepEqual(await connectCalls(page), ['retry', 'retry']);

    await page.locator('.dw-database-row').getByText('sandbox_db', { exact: true }).click();
    await page.getByRole('region', { name: '数据库表概览' }).getByText('demo_items', { exact: true }).waitFor();
    assert.equal(await home.count(), 0);

    await page.reload();
    await action(home, '连接 待连接库').waitFor();
    assert.equal(await recent.getAttribute('aria-selected'), 'true');
    assert.equal(await page.evaluate(() => window.homeFixture.savedRecent()[0]), 'retry');
    await all.click();
    await page.waitForFunction(({ value }) => document.querySelector('.dw-connection-home select[aria-label*="排序"]')?.value === value, { value: descending });
    assert.equal(await sort.inputValue(), descending);
    assert.deepEqual(await connectCalls(page), []);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function checkNarrowLayout(browser) {
  const page = await browser.newPage({ viewport: { width: 960, height: 650 } });
  page.setDefaultTimeout(12000);
  try {
    await page.goto(fixtureUrl + '?theme=oled&zoom=2');
    const home = homeRegion(page);
    await action(home, '新建连接').waitFor();
    await page.waitForFunction(() => {
      const root = document.querySelector('.dw-connection-home');
      const ratio = root?.getBoundingClientRect().width / root?.offsetWidth;
      return document.documentElement.dataset.oled === 'true' && Math.abs(ratio - 2) < 0.05;
    });
    await home.getByRole('tab', { name: '全部会话' }).click();
    const sort = home.getByRole('combobox', { name: /排序/ });
    assert.ok(await sort.isVisible());
    const search = home.getByRole('searchbox', { name: '搜索会话' });
    await search.fill('待连接库');
    await action(home, '连接 待连接库').waitFor();
    const sizes = await home.evaluate(element => ({ width: element.clientWidth, scroll: element.scrollWidth }));
    assert.ok(sizes.width > 0 && sizes.scroll <= sizes.width + 1, '首页在窄窗口和 200% 缩放时不可横向溢出');
    assert.deepEqual(await connectCalls(page), []);
    await home.screenshot({ path: '.qa/tests/ui/connection-home-oled-200.png', animations: 'disabled' });
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({
    channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge',
    headless: true,
  });
  try {
    await checkFirstUse(browser);
    console.log('PASS 首次使用、新建连接、AI 数据库设计与数据分析入口');
    await checkSavedConnections(browser);
    console.log('PASS 固定和最近去重、排序切换及重载恢复、子文件夹与搜索、重试、概览');
    await checkNarrowLayout(browser);
    console.log('PASS 纯黑主题、960px / 200% 缩放');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
