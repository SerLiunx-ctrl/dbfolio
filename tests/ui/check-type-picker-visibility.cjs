const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function openTypeEditor(page, { engine, draft, theme, zoom }) {
  const query = new URLSearchParams({ catalog: '', workspaceZoom: '', engine, theme, zoom: String(zoom) });
  if (draft) query.set('draft', '');
  await page.goto('http://127.0.0.1:1425/tests/fixtures/foreign-navigation.html?' + query);
  await page.getByRole('tab', { name: /结构/ }).click();
  const row = page.locator('[data-column-name="id"]');
  const cell = row.getByRole('cell', { name: 'id 字段类型 单元格', exact: true });

  // 窄列仍使用实际单元格的 overflow:hidden。
  await page.locator('.dw-resizable-schema-table').first().evaluate(table => {
    const col = table.querySelectorAll('col')[2];
    if (col) col.style.width = '100px';
  });

  await cell.dblclick();
  const combo = cell.getByRole('combobox');
  const arrow = cell.getByRole('button', { name: '展开字段类型列表', exact: true });
  await arrow.waitFor();
  return { row, cell, combo, arrow };
}

async function assertVisibleSuggestion(page, combo, option) {
  await option.waitFor();
  const optionId = await option.getAttribute('id');
  const inputLabel = await combo.getAttribute('aria-label');
  // 等待 Fluent 的定位完成，且鼠标能直接命中。Playwright 的 click 会自动滚动。
  await page.waitForFunction(({ optionId, inputLabel }) => {
    const suggestion = document.getElementById(optionId);
    const listbox = suggestion?.closest('[role="listbox"]');
    const input = Array.from(document.querySelectorAll('input[role="combobox"]'))
      .find(element => element.getAttribute('aria-label') === inputLabel);
    if (!suggestion || !listbox || !input) return false;

    const optionRect = suggestion.getBoundingClientRect();
    const popup = listbox.getBoundingClientRect();
    const anchor = input.getBoundingClientRect();
    const hit = document.elementFromPoint(
      optionRect.x + optionRect.width / 2,
      optionRect.y + optionRect.height / 2,
    );
    const horizontalGap = Math.max(popup.left - anchor.right, anchor.left - popup.right, 0);
    const verticalGap = Math.max(popup.top - anchor.bottom, anchor.top - popup.bottom, 0);
    return suggestion.contains(hit)
      && popup.left >= -1 && popup.top >= -1
      && popup.right <= innerWidth + 1 && popup.bottom <= innerHeight + 1
      && horizontalGap <= 12 && verticalGap <= 12;
  }, { optionId, inputLabel }, { timeout: 5000 });
}

async function run() {
  const browser = await chromium.launch({
    channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge',
    headless: true,
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1700, height: 1000 } });
    page.setDefaultNavigationTimeout(60000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));

    for (const engine of ['mysql', 'postgres', 'sqlite']) {
      for (const draft of [false, true]) {
        for (const theme of ['light', 'dark', 'oled']) {
          for (const zoom of [1, 2]) {
            const { row, cell, combo, arrow } = await openTypeEditor(page, { engine, draft, theme, zoom });
            const arrowRect = await arrow.boundingBox();
            const cellRect = await cell.boundingBox();
            assert(arrowRect.width >= 20 * zoom);
            assert(arrowRect.x >= cellRect.x && arrowRect.x + arrowRect.width <= cellRect.x + cellRect.width + 1);
            assert(await arrow.evaluate(element => {
              const rect = element.getBoundingClientRect();
              return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
            }));

            const listbox = page.getByRole('listbox');
            const bigint = page.getByRole('option', { name: /bigint/ });
            await bigint.waitFor();
            assert((await listbox.boundingBox()).width >= 270);
            assert.equal(await bigint.evaluate(element => Boolean(element.closest('td'))), false);
            await bigint.click();
            assert.equal(await combo.inputValue(), 'bigint');
            await arrow.click();
            await page.getByRole('option', { name: /integer/ }).waitFor();
            await combo.fill('可变');
            const varchar = page.getByRole('option', { name: /varchar/ });
            await assertVisibleSuggestion(page, combo, varchar);
            await varchar.click();
            assert.equal(await combo.inputValue(), 'varchar');
            await combo.fill('integer');
            await combo.press('ArrowDown');
            await combo.press('Enter');
            assert.equal(await combo.inputValue(), 'integer');
            await combo.fill('不存在的类型');
            await page.getByRole('option', { name: '没有匹配的类型' }).waitFor();
            await combo.press('Tab');
            assert(await row.getByText('integer', { exact: true }).count());

            if (engine === 'mysql' && !draft && zoom === 1) {
              await cell.dblclick();
              await page.screenshot({ path: '.qa/alpha37-picker-' + theme + '.png' });
            }
            console.log('PASS', engine, draft ? 'draft' : 'existing', theme, zoom * 100 + '%');
          }
        }
      }
    }
    assert.deepEqual(errors, []);

    await page.setViewportSize({ width: 790, height: 580 });
    const { cell, combo } = await openTypeEditor(page, {
      engine: 'sqlite', draft: false, theme: 'light', zoom: 2,
    });
    await combo.fill('可变');
    const varchar = page.getByRole('option', { name: /varchar/ });
    await assertVisibleSuggestion(page, combo, varchar);
    const beforeScroll = await combo.boundingBox();
    const initialPopup = await page.getByRole('listbox').boundingBox();
    assert(beforeScroll.x + beforeScroll.width > 700, '编辑器应靠近右侧');
    assert(beforeScroll.y + beforeScroll.height > 535, '编辑器应靠近底部');
    assert(initialPopup.y + initialPopup.height < beforeScroll.y, '底部空间不足时应向上展开');

    const scrolled = await cell.evaluate(element => {
      const container = element.closest('.dw-schema-scroll');
      container.scrollBy({ left: 18, top: 10, behavior: 'instant' });
      return container.scrollLeft > 0 && container.scrollTop > 0;
    });
    assert(scrolled, '应实际滚动结构表');
    await assertVisibleSuggestion(page, combo, varchar);
    const afterScroll = await combo.boundingBox();
    assert(afterScroll.x < beforeScroll.x && afterScroll.y < beforeScroll.y);
    await varchar.click();
    assert.equal(await combo.inputValue(), 'varchar');
    assert.deepEqual(errors, []);
    console.log('PASS SQLite 既有表 200% · 窗口右下角向上展开、滚动后仍贴近字段并可点击');
  } finally {
    await browser.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
