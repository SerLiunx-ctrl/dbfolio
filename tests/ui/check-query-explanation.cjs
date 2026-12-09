const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.DBFOLIO_UI_URL || 'http://127.0.0.1:1425';
const sql = "WITH article_tags AS (SELECT * FROM tags) SELECT p.title, t.title FROM posts p JOIN article_tags t ON t.id=p.id;";

async function run() {
  const browser = await chromium.launch({ channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1260, height: 870 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '/tests/fixtures/query-script.html');
    await page.waitForFunction(() => window.monaco?.editor.getEditors().some(editor => editor.getModel()));
    await page.evaluate(text => {
      window.explainFixture = true;
      const editor = window.monaco.editor.getEditors()[0];
      editor.getModel().setValue(text + "\nSELECT 17;");
      editor.setPosition({lineNumber: 1, column: 20});
      editor.focus();
    }, sql);
    const firstLine = page.locator('.view-line').first();
    await firstLine.click({ button: 'right', position: { x: 30, y: 6 } });
    const item = page.getByRole('menuitem', { name: 'AI 解释 SQL', exact: true });
    await item.waitFor();
    const important = ['执行当前语句', '格式化 SQL（选中优先）', 'AI 解释 SQL', '保存 SQL 文件', '打开查询历史中心', '剪切', '复制', '粘贴', '命令面板'];
    for (const label of important) {
      const icon = await page.locator('[role=menuitem]').filter({ has: page.locator('.action-label[aria-label=' + JSON.stringify(label) + ']') }).evaluate(el => {
        const style = getComputedStyle(el, '::before');
        return [style.content, style.fontFamily];
      });
      assert(!['none', 'normal', '""'].includes(icon[0]) && icon[1].includes('codicon'), label + ' 没有图标');
    }
    await item.click();
    const dialog = page.getByRole('dialog', { name: 'AI 解释 SQL', exact: true });
    await dialog.getByText('模拟模型服务 · query-explain · 2 个引用对象').waitFor();
    assert.equal(await page.evaluate(() => window.calls.filter(call => call.command === 'query_ai').length), 0);
    await dialog.getByText('表结构与完整字段（2 个对象）').click();
    await dialog.getByText(/完整字段备注/).waitFor();
    await dialog.getByRole('button', { name: '发送并解释', exact: true }).click();
    await dialog.getByText('查询每篇文章的标题和标签。').waitFor();
    await dialog.getByText('标签与文章多对多关系需要确认').waitFor();
    assert.equal(await dialog.getByRole('button', { name: /替换|执行/ }).count(), 0);
    const actual = await page.evaluate(() => ({
      request: window.calls.find(call => call.command === 'query_ai').args.request,
      model: window.monaco.editor.getEditors()[0].getModel().getValue(),
      execution: window.calls.filter(call => ['query_execute', 'query_explain', 'query_fetch_page'].includes(call.command)).length,
    }));
    assert.equal(actual.request.mode, 'explain');
    assert.equal(actual.request.sql, sql.slice(0, -1));
    assert.equal(actual.model, sql + '\nSELECT 17;');
    assert.equal(actual.execution, 0);
    assert.deepEqual(actual.request.context.map(meta => meta.name).sort(), ['posts', 'tags']);
    assert.equal(actual.request.context[0].columns[1].defaultValue, '未命名');
    assert.equal(actual.request.context[0].columns[1].comment, '完整字段备注');
    assert.deepEqual(actual.request.context[0].primaryKey, ['id']);
    assert(!JSON.stringify(actual.request.context).includes('DO NOT SEND'));
    await dialog.getByRole('button', { name: '关闭' }).click();
    await dialog.waitFor({state:'hidden'});

    await page.evaluate(() => {
      window.metadataFailure = 'tags';
      const editor = window.monaco.editor.getEditors()[0];
      editor.setSelection(editor.getModel().getFullModelRange());
      editor.focus();
    });
    await page.keyboard.press('Shift+F10');
    await item.waitFor();
    assert.equal(await page.getByRole('menuitem', {name:'执行选中 SQL', exact:true}).count(), 1);
    // Monaco delays its mouse-up handler by 100 ms after opening a menu.
    await page.waitForTimeout(150);
    await item.click();
    await dialog.getByRole('alert').filter({hasText:/无法读取 tags 的完整结构/}).waitFor();
    assert(await dialog.getByRole('button', {name:'发送并解释'}).isDisabled());
    assert.equal(await page.evaluate(() => window.calls.filter(call => call.command === 'query_ai').length), 1);
    assert.deepEqual(errors, []);
    console.log('PASS 右键图标、光标与选区、CTE 解析、完整字段预览、确认发送和元数据错误');
  } finally {
    await browser.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
