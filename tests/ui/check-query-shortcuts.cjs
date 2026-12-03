const assert = require('node:assert/strict');
const { writeFileSync } = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const fixture = 'http://127.0.0.1:1425/tests/fixtures/query-shortcuts.html';
const commandCount = (page, command) => page.evaluate(name => window.calls.filter(call => call.command === name).length, command);
const waitForCommand = (page, command, count) => page.waitForFunction(
  ({ name, count }) => window.calls.filter(call => call.command === name).length === count,
  { name: command, count },
);
const editor = page => page.locator('.monaco-editor .view-line').first();
const setSql = async (page, sql) => {
  await page.evaluate(text => window.setSql(text), sql);
  await editor(page).click({ position: { x: 15, y: 8 } });
};

async function openQuery(page, path = fixture) {
  await page.goto(path);
  await page.locator('.monaco-editor textarea').first().waitFor();
  await page.waitForFunction(() => window.getSql?.() === 'select 1;');
}

async function checkWindows(page) {
  await openQuery(page);
  await setSql(page, 'select 43 as value;');
  await page.keyboard.press('Control+s');
  await waitForCommand(page, 'sql_file_write', 1);
  assert.equal(await page.evaluate(() => window.calls.filter(call => call.command === 'sql_file_write').at(-1).args.text), 'select 43 as value;');
  await page.evaluate(async () => {
    const shortcuts = window.shortcuts.getState();
    await shortcuts.save({ ...shortcuts.bindings, save: 'Ctrl+Alt+S', execute: 'F6', formatSql: 'Ctrl+Alt+F' });
  });
  await setSql(page, 'select 44 as value;');
  await page.keyboard.press('Control+s');
  assert.equal(await commandCount(page, 'sql_file_write'), 1);
  await page.keyboard.press('Control+Alt+s');
  await waitForCommand(page, 'sql_file_write', 2);

  await page.keyboard.press('Control+Enter');
  assert.equal(await commandCount(page, 'query_execute'), 0);
  await setSql(page, 'select 44 as value;');
  await page.keyboard.press('F6');
  await waitForCommand(page, 'query_execute', 1);

  await setSql(page, 'select id,name from test where id=1;');
  await page.keyboard.press('Control+Alt+f');
  await page.waitForFunction(() => window.getSql().includes('\n'));
  await page.getByRole('button', { name: '切换活动工作区', exact: true }).click();
  await page.keyboard.press('Control+Alt+s');
  assert.equal(await commandCount(page, 'sql_file_write'), 2);
  assert.equal(await page.evaluate(() => window.otherSaves), 1);
  console.log('PASS real QueryWorkspace and Monaco on Windows: default and custom Ctrl bindings and hidden editor isolation');
}

async function checkMac(page) {
  await openQuery(page, fixture + '?macos');
  await setSql(page, 'select 43 as value;');
  await page.keyboard.press('Control+s');
  assert.equal(await commandCount(page, 'sql_file_write'), 0);
  await page.keyboard.press('Meta+s');
  await waitForCommand(page, 'sql_file_write', 1);
  assert.equal(await page.evaluate(() => window.file), 'select 43 as value;');

  await setSql(page, 'select id,name from test where id=1;');
  await page.keyboard.press('Meta+Shift+F');
  await page.waitForFunction(() => window.getSql().includes('\n'));
  await page.keyboard.press('Meta+Enter');
  await waitForCommand(page, 'query_execute', 1);
  await page.getByRole('button', { name: '切换活动工作区', exact: true }).click();
  await page.keyboard.press('Meta+s');
  assert.equal(await commandCount(page, 'sql_file_write'), 1);
  assert.equal(await page.evaluate(() => window.otherSaves), 1);
  console.log('PASS real QueryWorkspace and Monaco with macOS Command save, format, execute, and scope isolation');
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    if (new URLSearchParams(location.search).has('macos')) {
      window.isTauri = true;
      Object.defineProperty(navigator, 'platform', { value: 'MacIntel' });
    }
  });
  try {
    await checkWindows(page);
    await checkMac(page);
    assert.deepEqual(errors, []);
  } catch (error) {
    const state = await page.evaluate(() => ({
      calls: window.calls.slice(-20), body: document.body.innerText, active: document.activeElement?.outerHTML,
    }));
    writeFileSync('.qa/query-shortcut-failure.json', JSON.stringify(state, null, 2));
    throw error;
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
