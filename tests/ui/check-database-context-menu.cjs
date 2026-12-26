const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const base = process.env.DBFOLIO_UI_URL || 'http://127.0.0.1:1425';
const databaseMenu = '数据库右键菜单';
const commonActions = ['隐藏视图', '刷新对象', '数据库信息'];
const mysqlActions = [
  '新建查询', '新建表', '导入与导出', '结构工具', ...commonActions, '数据库管理',
];

async function run() {
  const browser = await chromium.launch({
    channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge',
    headless: true,
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 680 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const menu = name => page.getByRole('menu', { name, exact: true });
    const item = (group, name) => menu(group).getByRole('menuitem', { name, exact: true });
    const database = page.getByText('demo', { exact: true });
    const root = menu(databaseMenu);
    const actions = name => menu(name).getByRole('menuitem').allTextContents()
      .then(titles => titles.map(title => title.trim()));

    async function configure(engine, readOnly = false, query = '') {
      await page.goto(base + '/tests/fixtures/readonly-actions.html' + query);
      await database.waitFor();
      await page.evaluate(({ engine, readOnly }) => {
        window.sessions.setState(state => ({
          sessions: state.sessions.map(session =>
            session.id === 's' ? { ...session, engine, readOnly } : session),
        }));
      }, { engine, readOnly });
    }

    async function open() {
      await database.click({ button: 'right' });
      await root.waitFor();
    }

    async function reveal(group, expected) {
      const trigger = item(databaseMenu, group);
      assert.equal(await trigger.getAttribute('aria-haspopup'), 'menu');
      await trigger.hover();
      await menu(group).waitFor();
      assert.deepEqual(await actions(group), expected, group);
    }

    async function returnToRoot(group) {
      await page.keyboard.press('Escape');
      await menu(group).waitFor({ state: 'hidden' });
      assert(await root.isVisible(), '关闭二级菜单应保留主菜单');
    }

    await configure('mysql');
    await open();
    assert.deepEqual(await actions(databaseMenu), mysqlActions);
    await reveal('导入与导出', ['导入 SQL 文件…', '导出 SQL 文件…']);
    await returnToRoot('导入与导出');
    await reveal('数据库管理', ['新建数据库', '删除数据库']);
    await returnToRoot('数据库管理');

    const structure = item(databaseMenu, '结构工具');
    await structure.focus();
    await page.keyboard.press('ArrowRight');
    await menu('结构工具').waitFor();
    assert.deepEqual(await actions('结构工具'), ['ER 关系图', '数据字典', '管理数据库对象…', '触发器']);
    assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), 'ER 关系图');
    await page.keyboard.press('ArrowDown');
    assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), '数据字典');
    await page.keyboard.press('ArrowLeft');
    await menu('结构工具').waitFor({ state: 'hidden' });
    assert.equal(await page.evaluate(() => document.activeElement?.textContent.trim()), '结构工具');
    await page.keyboard.press('ArrowRight');
    await menu('结构工具').waitFor();
    await page.keyboard.press('Enter');
    await root.waitFor({ state: 'hidden' });
    await menu('结构工具').waitFor({ state: 'hidden' });
    assert.deepEqual(await page.evaluate(() => {
      const state = window.tabs.getState();
      const tab = state.tabs.find(candidate => candidate.id === state.activeId);
      return [tab?.kind, tab?.sessionId, tab?.database];
    }), ['er', 's', 'demo']);

    await open();
    await item(databaseMenu, '隐藏视图').click();
    await root.waitFor({ state: 'hidden' });
    await open();
    await item(databaseMenu, '显示视图').waitFor();
    await page.keyboard.press('Escape');
    await root.waitFor({ state: 'hidden' });
    console.log('PASS MySQL 分组顺序、鼠标和键盘导航、ER 入口及视图开关');

    await configure('mysql', true);
    await open();
    assert.deepEqual(await actions(databaseMenu), [
      '新建查询', '导入与导出', '结构工具', ...commonActions,
    ]);
    await reveal('导入与导出', ['导入 SQL 文件…', '导出 SQL 文件…']);
    await returnToRoot('导入与导出');
    await page.keyboard.press('Escape');
    await root.waitFor({ state: 'hidden' });

    const engines = [
      {
        engine: 'postgres',
        rootActions: ['新建查询', '新建表', '结构工具', ...commonActions, '数据库管理'],
        tools: ['ER 关系图', '数据字典', '数据库扩展', '触发器'],
        management: ['数据库管理', ['新建数据库', '删除数据库']],
      },
      {
        engine: 'sqlite',
        rootActions: ['新建查询', '新建表', '结构工具', ...commonActions],
        tools: ['ER 关系图', '数据字典', '触发器'],
      },
      {
        engine: 'dameng',
        rootActions: ['新建查询', '新建表', '导入 SQL 文件…', '结构工具', ...commonActions, '模式管理'],
        tools: ['ER 关系图', '数据字典'],
        management: ['模式管理', ['新建模式', '删除模式']],
      },
    ];
    for (const { engine, rootActions, tools, management } of engines) {
      await configure(engine);
      await open();
      assert.deepEqual(await actions(databaseMenu), rootActions, engine);
      await reveal('结构工具', tools);
      await returnToRoot('结构工具');
      if (management) {
        await reveal(...management);
        await returnToRoot(management[0]);
      }
      await page.keyboard.press('Escape');
      await root.waitFor({ state: 'hidden' });
    }
    console.log('PASS 只读 MySQL、PostgreSQL、SQLite 和达梦的菜单可用项');

    const viewport = { width: 540, height: 340 };
    await page.setViewportSize(viewport);
    await configure('mysql');
    await database.evaluate((row, size) => row.dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      button: 2,
      clientX: size.width - 9,
      clientY: size.height - 9,
    })), viewport);
    await root.waitFor();
    await reveal('结构工具', ['ER 关系图', '数据字典', '管理数据库对象…', '触发器']);
    await page.waitForFunction(() => {
      const popovers = [...document.querySelectorAll('.fui-MenuPopover')];
      return popovers.length === 2 && popovers.every(node => getComputedStyle(node).opacity === '1');
    });
    const surface = locator => locator.locator('xpath=ancestor::*[contains(@class,"fui-MenuPopover")][1]');
    const rootBox = await surface(root).boundingBox();
    const childBox = await surface(menu('结构工具')).boundingBox();
    for (const box of [rootBox, childBox]) {
      assert(box && box.x >= -1 && box.y >= -1 &&
        box.x + box.width <= viewport.width + 1 && box.y + box.height <= viewport.height + 1,
      '菜单边界超出视口: ' + JSON.stringify(box));
    }
    assert(childBox.x < rootBox.x, '右边缘应向左展开子菜单: ' + JSON.stringify({ rootBox, childBox }));
    await page.setViewportSize({ width: 1000, height: 680 });
    for (const [engine, object] of [['mysql', 'database'], ['dameng', 'schema']]) {
      await configure(engine, false, '?lang=en');
      await database.click({ button: 'right' });
      const group = 'Manage ' + object;
      await item('Database context menu', group).hover();
      await menu(group).waitFor();
      assert.deepEqual(await actions(group), ['New ' + object, 'Drop ' + object]);
    }
    assert.deepEqual(errors, []);
    console.log('PASS 视口右下角的主菜单和子菜单完整可见');
  } finally {
    await browser.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
