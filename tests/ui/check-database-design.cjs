const assert = require('node:assert/strict');
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const url = 'http://127.0.0.1:1425/tests/fixtures/database-design.html';
const planKey = 'database_design_plans_v1';

async function checkMigration(browser, theme) {
  const page = await browser.newPage({ viewport: theme ? { width: 760, height: 700 } : { width: 1100, height: 850 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url + theme);
  const tab = name => page.getByRole('tab', { name, exact: true });
  const button = name => page.getByRole('button', { name, exact: true });
  await button('导入 MySQL 结构').click();
  const dialog = page.getByRole('dialog', { name: '导入 MySQL 表结构' });
  await dialog.getByRole('combobox', { name: /^MySQL 会话/ }).selectOption('readonly-mysql');
  await dialog.getByRole('combobox', { name: /^数据库/ }).selectOption('orders_live');
  await dialog.getByRole('button', { name: '导入结构', exact: true }).click();
  await tab('迁移差异').waitFor();
  await tab('需求与生成').click();
  await page.getByRole('textbox', { name: '方案名称' }).fill('配送迁移方案');
  await page.getByRole('textbox', { name: '业务需求' }).fill('新增配送备注字段');
  assert.equal(await button('生成修改建议').isEnabled(), false);
  await page.getByRole('checkbox', { name: '将当前表结构发给 AI', exact: true }).check();
  await button('生成修改建议').click();
  await button('审阅候选差异').click();
  await page.getByText('新增配送备注字段', { exact: true }).first().waitFor();
  await page.getByText('移除字段需要人工处理', { exact: true }).waitFor();
  assert.equal(await button('本次 AI 改动').getAttribute('aria-pressed'), 'true');
  assert.equal(await button('复制迁移 SQL').count(), 0);
  const submitted = await page.evaluate(() => window.designFixture.calls.find(call => call.command === 'database_design_generate').args.request);
  assert.equal(submitted.revision, true);
  assert.equal(submitted.current.database, 'orders_live');
  assert.equal(submitted.current.tables[1].columns.some(column => column.name === 'delivery_note'), false);

  const note = page.getByRole('checkbox', { name: '选择 orders / delivery_note', exact: true });
  const index = page.getByRole('checkbox', { name: '选择 orders / idx_orders_delivery_note', exact: true });
  assert.equal(await button('采用所选改动').isEnabled(), false);
  await index.check();
  assert.equal(await note.isChecked(), true);
  await note.uncheck();
  assert.equal(await index.isChecked(), false);
  await note.check();
  await button('采用所选改动').click();
  await page.getByLabel('迁移 SQL 预览', { exact: true }).waitFor();
  assert.equal(await button('最终迁移').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await page.evaluate(() => window.designFixture.calls.find(call =>
    call.command === 'database_design_candidate_adopt').args.selectedIds), ['orders.delivery_note']);
  await button('复制迁移 SQL').click();
  await page.waitForFunction(() => window.designFixture.calls.some(call =>
    call.command === 'clipboard_write_text' && call.args.text.includes('ADD COLUMN `delivery_note`')));
  await button('导出迁移 SQL').click();
  await page.waitForFunction(() => window.designFixture.calls.some(call =>
    call.command === 'sql_file_write' && call.args.path.endsWith('orders_live-migration.sql')
      && call.args.text.includes('ADD COLUMN `delivery_note`')));
  await button('保存方案').click();
  await page.waitForFunction(key => {
    const stored = JSON.parse(sessionStorage.getItem(key) || 'null');
    return stored?.items?.some(item => item.name === '配送迁移方案'
      && item.design.tables[1].columns.some(column => column.name === 'delivery_note')
      && item.design.tables[1].columns.some(column => column.name === 'id')
      && item.design.tables[1].indexes.length === 0
      && item.imported?.sessionId === 'readonly-mysql'
      && !item.imported.design.tables[1].columns.some(column => column.name === 'delivery_note'));
  }, planKey);

  await page.reload();
  await page.getByText('配送迁移方案', { exact: true }).first().click();
  await tab('迁移差异').click();
  await page.getByLabel('迁移 SQL 预览', { exact: true }).waitFor();
  await tab('需求与生成').click();
  await page.evaluate(() => { window.designFixture.destructiveRevision = true; });
  await page.getByRole('textbox', { name: '业务需求' }).fill('移除主键字段');
  await page.getByRole('checkbox', { name: '将当前表结构发给 AI', exact: true }).check();
  await button('生成修改建议').click();
  await button('审阅候选差异').click();
  await page.getByText('移除字段需要人工处理', { exact: true }).waitFor();
  assert.equal(await page.getByText('新增配送备注字段', { exact: true }).count(), 0);
  assert.equal(await button('采用所选改动').isEnabled(), false);
  assert.equal(await button('复制迁移 SQL').isVisible(), false);
  assert.equal(await page.getByLabel('迁移 SQL 预览', { exact: true }).count(), 0);
  await button('定位到结构').click();
  await page.getByRole('textbox', { name: '字段 1 名称', exact: true }).waitFor();
  assert.equal(await page.getByRole('textbox', { name: '字段 1 名称', exact: true }).inputValue(), 'id');
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-design-editor-target') === 'column-0');
  await button('删除字段 1').click();
  await tab('迁移差异').click();
  await button('最终迁移').click();
  await page.getByText('移除字段需要人工处理', { exact: true }).waitFor();
  assert.equal(await button('导出迁移 SQL').isEnabled(), false);
  await button('恢复原定义').click();
  await page.getByLabel('迁移 SQL 预览', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.designFixture.calls.filter(call => call.command === 'database_design_trial').length), 0);
  assert.deepEqual(errors, []);
  await page.close();
}

async function main() {
  const channel = process.env.DBFOLIO_TEST_BROWSER || 'msedge';
  const browser = channel === 'webkit' ? await webkit.launch() : await chromium.launch({ channel });
  try {
    for (const theme of ['', '?oled']) {
      const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => {
        if (message.type() === 'error' && /cannot be a descendant|cannot contain a nested/.test(message.text())) errors.push(message.text());
      });
      await page.goto(url + theme);
      await page.getByRole('heading', { name: 'AI 数据库设计', exact: true }).waitFor();
      const name = page.getByRole('textbox', { name: '方案名称' });
      const database = page.getByRole('textbox', { name: '数据库名称' });
      const tab = label => page.getByRole('tab', { name: label, exact: true });
      const button = label => page.getByRole('button', { name: label, exact: true });
      await name.fill('订单演示方案');
      await database.fill('manual_shop');
      await page.getByRole('textbox', { name: '业务需求' }).fill('客户可以下多个订单，客户邮箱必须唯一。');
      await button('生成设计方案').click();
      await button('采用到草案').waitFor();
      assert.equal(await database.inputValue(), 'manual_shop');
      await button('采用到草案').click();

      await tab('关系图').click();
      await page.getByRole('img', { name: '设计稿 ER 图' }).waitFor();
      await page.getByRole('list', { name: '外键映射' }).getByText('fk_orders_customer').waitFor();
      await button('打开表结构 customers').click();
      await page.getByRole('textbox', { name: '字段 2 名称', exact: true }).fill('contact_email');
      await page.evaluate(() => { window.designFixture.failSave = true; });
      await button('保存方案').click();
      await page.getByRole('alert').filter({ hasText: '模拟保存失败' }).waitFor();
      assert.equal(await page.getByRole('textbox', { name: '字段 2 名称', exact: true }).inputValue(), 'contact_email');
      await page.evaluate(() => { window.designFixture.failSave = false; });
      await button('保存方案').click();
      await page.waitForFunction(key => {
        const stored = JSON.parse(sessionStorage.getItem(key) || 'null');
        return stored?.items?.some(item => item.name === '订单演示方案'
          && item.design.tables[0].columns[1].name === 'contact_email');
      }, planKey);

      await page.reload();
      await page.getByText('订单演示方案', { exact: true }).first().click();
      await tab('SQL 预览').click();
      await page.waitForFunction(() => window.designFixture.calls.some(call =>
        call.command === 'database_design_preview' && call.args.design.tables[0].columns[1].name === 'contact_email'));
      await page.getByText(/CREATE TABLE shop\.customers/).first().waitFor();
      const sessions = page.getByLabel('MySQL 会话', { exact: true });
      assert.equal(await sessions.getByRole('option', { name: '只读 MySQL' }).count(), 0);
      await sessions.selectOption('local-mysql');
      await button('试建新库').click();
      const confirm = page.getByRole('dialog', { name: '在 MySQL 新库试建' });
      await confirm.waitFor();
      assert.equal(await page.evaluate(() => window.designFixture.calls.filter(call => call.command === 'database_design_trial').length), 0);
      await confirm.getByRole('button', { name: '确认试建', exact: true }).click();
      await page.getByText(/dbfolio_design_fixture/).first().waitFor();
      const request = await page.evaluate(() => window.designFixture.calls.find(call => call.command === 'database_design_trial').args);
      assert.equal(request.sessionId, 'local-mysql');
      assert.equal(request.originTabId, 'design-fixture');
      assert.match(request.taskId, /^[a-f0-9-]{36}$/);
      assert.equal(request.design.tables[0].columns[1].name, 'contact_email');
      assert.deepEqual(errors, []);
      await page.close();
      await checkMigration(browser, theme);
    }
    console.log('通过 AI 候选采用、关系图、保存失败保留编辑、重开预览、只读会话过滤及试建确认（亮色 / OLED）');
    console.log('通过只读 MySQL 导入、本轮与最终差异、跳过误删、索引依赖联动、选择性导出、定位、恢复与重开（亮色 / OLED）');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
