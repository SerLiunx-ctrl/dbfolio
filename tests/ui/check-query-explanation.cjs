const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const base = process.env.DBFOLIO_UI_URL || 'http://127.0.0.1:1425';
const sql = "WITH article_tags AS (SELECT * FROM tags) SELECT p.title, t.title FROM posts p JOIN article_tags t ON t.id=p.id;";

async function run() {
  const browser = await chromium.launch({ channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge', headless: true });
  try {
    for (const language of ['zh-CN', 'en']) {
      await checkExplanation(browser, language);
    }
  } finally {
    await browser.close();
  }
}

async function checkExplanation(browser, language) {
  const t = (zh, en) => language === 'en' ? en : zh;
  const explain = t('AI 解释 SQL', 'Explain SQL with AI');
  const send = t('发送并解释', 'Send and explain');
  const page = await browser.newPage({ viewport: { width: 1260, height: 870 } });
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '/tests/fixtures/query-script.html' + t('', '?lang=en'));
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
    const item = page.getByRole('menuitem', { name: explain, exact: true });
    await item.waitFor();
    const checkIcon = async label => {
      const icon = await page.locator('[role=menuitem]').filter({ has: page.locator('.action-label[aria-label=' + JSON.stringify(label) + ']') }).evaluate(el => {
        const style = getComputedStyle(el, '::before');
        return [style.content, style.fontFamily];
      });
      assert(/[\uE000-\uF8FF]/.test(icon[0]) && icon[1].includes('codicon'), label + ' 没有图标');
    };
    for (const label of [
      t('执行当前语句', 'Run current statement'),
      t('格式化 SQL（选中优先）', 'Format SQL (selection first)'),
      explain,
      t('保存 SQL 文件', 'Save SQL file'),
      t('打开查询历史中心', 'Open query history'),
      t('更改所有匹配项', 'Change All Occurrences'),
      t('剪切', 'Cut'), t('复制', 'Copy'), t('粘贴', 'Paste'),
      t('命令面板', 'Command Palette'),
    ]) await checkIcon(label);
    // Monaco delays its mouse-up handler by 100 ms after opening a menu.
    await page.waitForTimeout(150);
    await item.click();
    const dialog = page.getByRole('dialog', { name: explain, exact: true });
    await dialog.getByText('模拟模型服务 · query-explain · 2' + t(' 个引用对象', ' referenced objects')).waitFor();
    assert.equal(await page.evaluate(() => window.calls.filter(call => call.command === 'query_ai').length), 0);
    await dialog.getByText(t('表结构与完整字段（2 个对象）', 'Schemas and all columns (2 objects)')).click();
    await dialog.getByText(/完整字段备注/).waitFor();
    await dialog.getByRole('button', { name: send, exact: true }).click();
    await dialog.getByText('查询每篇文章的标题和标签。').waitFor();
    await dialog.getByText('标签与文章多对多关系需要确认').waitFor();
    assert.equal(await dialog.getByRole('button', { name: t(/替换|执行/, /Replace|Run|Execute/) }).count(), 0);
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
    await dialog.getByRole('button', { name: t('关闭', 'Close') }).click();
    await dialog.waitFor({state:'hidden'});

    await page.evaluate(() => {
      window.metadataFailure = 'tags';
      const editor = window.monaco.editor.getEditors()[0];
      editor.setSelection(editor.getModel().getFullModelRange());
      editor.focus();
    });
    await page.keyboard.press('Shift+F10');
    await item.waitFor();
    await checkIcon(t('执行选中 SQL', 'Run selected SQL'));
    await checkIcon(t('AI 格式化 SQL', 'Format SQL with AI'));
    await checkIcon(t('AI 优化 SQL', 'Optimize SQL with AI'));
    // Monaco delays its mouse-up handler by 100 ms after opening a menu.
    await page.waitForTimeout(150);
    await item.click();
    await dialog.getByRole('alert').filter({hasText: t('无法读取 tags 的完整结构', 'Cannot read the full schema of tags')}).waitFor();
    assert(await dialog.getByRole('button', {name: send}).isDisabled());
    assert.equal(await page.evaluate(() => window.calls.filter(call => call.command === 'query_ai').length), 1);
    assert.deepEqual(errors, []);
    console.log(language, 'PASS 右键图标、光标与选区、CTE 解析、完整字段预览、确认发送和元数据错误');
  } finally {
    await page.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
