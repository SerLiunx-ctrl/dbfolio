const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { version, releaseDate } = require('../../package.json');

const base = process.env.DBFOLIO_UI_URL || 'http://127.0.0.1:1425';
const [year, month, day] = releaseDate.split('-');
const release = version + ' - ' + year + '年' + month + '月' + day + '日';
const actions = ['历史中心', '数据分析', 'AI 数据库设计', '任务中心'];

async function run() {
  const browser = await chromium.launch({ channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 760 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const footer = page.locator('.dw-status-bar');
    const utilities = footer.getByRole('navigation', { name: '常用工具', exact: true });
    const versionButton = footer.getByRole('button', { name: '关于 DBFolio · ' + release, exact: true });
    const action = name => utilities.getByRole('button', { name, exact: true });

    for (const { width, theme } of [
      { width: 1280, theme: 'light' },
      { width: 700, theme: 'dark' },
      { width: 390, theme: 'oled' },
    ]) {
      await page.setViewportSize({ width, height: 760 });
      await page.goto(base + '/tests/fixtures/connection-home.html?theme=' + theme, { waitUntil: 'domcontentloaded' });
      await versionButton.waitFor();
      await page.waitForFunction(() => window.homeFixture.appearanceLoaded());
      assert.equal(await versionButton.locator('time').getAttribute('datetime'), releaseDate);
      assert.deepEqual(await utilities.getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label'))), actions);
      const geometry = await footer.locator('.dw-status-row').evaluate(row => {
        const rect = row.getBoundingClientRect();
        const version = row.querySelector('.dw-status-release').getBoundingClientRect();
        const tools = row.querySelector('.dw-status-tools').getBoundingClientRect();
        const label = row.querySelector('.dw-status-tools .dw-status-action-label');
        return {
          fits: row.scrollWidth <= row.clientWidth + 1 && tools.right <= rect.right && version.right <= tools.left,
          showLabels: getComputedStyle(label).display !== 'none',
          versionFits: row.querySelector('.dw-status-release-text').scrollWidth <= version.width,
        };
      });
      assert(geometry.fits, '底栏不能出现横向滚动或遮挡按钮，宽度 ' + width);
      assert(geometry.versionFits, '版本和日期应完整显示，宽度 ' + width);
      assert.equal(geometry.showLabels, width > 720);
    }
    console.log('PASS 亮色、暗色和 OLED 的左侧版本日期、四个入口和窄栏布局');

    await page.setViewportSize({ width: 1280, height: 760 });
    await page.goto(base + '/tests/fixtures/connection-home.html?empty');
    async function openAndDismiss(button, title) {
      await button.click();
      const dialog = page.getByRole('dialog', { name: title, exact: true });
      await dialog.waitFor();
      await page.keyboard.press('Escape');
      await dialog.waitFor({ state: 'hidden' });
    }
    await openAndDismiss(versionButton, '关于 DBFolio');
    await openAndDismiss(action('历史中心'), '查询历史中心');
    await openAndDismiss(action('数据分析'), '数据分析与图表');
    await openAndDismiss(action('任务中心'), '任务中心');
    await action('AI 数据库设计').click();
    await page.getByRole('region', { name: 'AI 数据库设计工作台' }).waitFor();

    await page.getByRole('navigation', { name: '应用菜单' }).getByRole('button', { name: '工具', exact: true }).click();
    await page.getByRole('menu', { name: '工具' }).getByRole('menuitem', { name: /^快速打开…/ }).click();
    const quick = page.getByRole('dialog', { name: '快速打开', exact: true });
    await quick.getByRole('textbox', { name: '搜索快速打开项目' }).waitFor();
    await page.keyboard.press('Escape');
    await quick.waitFor({ state: 'hidden' });
    await page.keyboard.press('Control+p');
    await quick.waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS 关于、全部底栏入口、顶部快速打开与 Ctrl+P');
  } finally {
    await browser.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
