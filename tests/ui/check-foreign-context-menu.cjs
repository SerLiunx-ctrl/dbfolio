const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const base = process.env.DBFOLIO_UI_URL || 'http://127.0.0.1:1425';
const label = '外键右键菜单';
const rowActions = ['添加外键', '编辑外键', '删除外键'];

async function run() {
  const browser = await chromium.launch({
    channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge',
    headless: true,
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1080, height: 720 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const menu = page.getByRole('menu', { name: label, exact: true });
    const item = name => menu.getByRole('menuitem', { name, exact: true });
    const row = page.getByRole('row', { name: /fk_parent/ });
    const currentActions = () => menu.getByRole('menuitem').allTextContents()
      .then(titles => titles.map(title => title.trim()));
    const goto = query => page.goto(base + '/tests/fixtures/foreign-navigation.html?' + query);
    async function cancel(dialog) {
      await dialog.getByRole('button', { name: '取消', exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
    }

    for (const engine of ['mysql', 'postgres', 'dameng']) {
      await goto('engine=' + engine);
      await row.click({ button: 'right' });
      await menu.waitFor();
      assert.deepEqual(await currentActions(), rowActions);
      const menuSurface = menu.locator('xpath=ancestor::*[contains(@class,"fui-MenuPopover")][1]');
      const overflow = await menuSurface.evaluate(element => element.scrollWidth - element.clientWidth);
      assert.ok(overflow <= 1, '菜单应无横向滚动条');

      await item('编辑外键').focus();
      await page.keyboard.press('Enter');
      const edit = page.getByRole('dialog', { name: '编辑外键 · items' });
      await edit.waitFor();
      await menu.waitFor({ state: 'hidden' });
      assert.equal(await edit.getByRole('textbox', { name: '外键名' }).inputValue(), 'fk_parent');
      await cancel(edit);

      await row.click({ button: 'right' });
      await item('删除外键').click();
      const remove = page.getByRole('dialog', { name: '删除外键 · fk_parent' });
      await remove.waitFor();
      await menu.waitFor({ state: 'hidden' });
      if (engine === 'dameng') {
        await remove.locator('.monaco-editor').waitFor();
      } else {
        await remove.getByText('ALTER TABLE items DROP CONSTRAINT fk_parent', { exact: true }).waitFor();
      }
      await cancel(remove);
      const calls = await page.evaluate(() => window.calls);
      assert.equal(calls.find(call => call.command === 'ddl_preview').args.spec.name, 'fk_parent');
      assert.equal(calls.some(call => call.command === 'ddl_apply'), false);
      console.log('PASS ' + engine + '：行右键、键盘编辑、删除 SQL 预览及取消');
    }

    await goto('engine=mysql&empty');
    await page.getByText('无外键', { exact: true }).click({ button: 'right' });
    await menu.waitFor();
    assert.deepEqual(await currentActions(), ['添加外键']);
    await item('添加外键').click();
    const add = page.getByRole('dialog', { name: '添加外键 · items' });
    await add.waitFor();
    await menu.waitFor({ state: 'hidden' });
    assert.equal(await add.getByRole('textbox', { name: '外键名' }).inputValue(), '');
    await cancel(add);
    console.log('PASS 空列表右键复用添加外键入口');

    for (const query of ['engine=mysql&readonly', 'engine=sqlite']) {
      await goto(query);
      await row.click({ button: 'right' });
      await menu.waitFor();
      assert.deepEqual(await currentActions(), rowActions);
      for (const name of rowActions) assert.ok(await item(name).isDisabled(), query + ' ' + name);
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'hidden' });
      assert.equal(await page.getByRole('dialog').count(), 0);
      assert.equal(await page.evaluate(() => window.calls.some(call => call.command === 'ddl_apply')), false);
    }
    assert.deepEqual(errors, []);
    console.log('PASS 只读会话与 SQLite 禁用修改，Esc 关闭菜单');
  } finally {
    await browser.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
