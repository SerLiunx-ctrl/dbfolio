const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { chromium, webkit } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function checkMotion(page) {
  const hasAnimation = selector => page.locator(selector).evaluate(el => getComputedStyle(el).animationName !== 'none');
  assert(await hasAnimation('h1'), '标题应有入场动效');
  await page.locator('#workspace').evaluate(el => el.scrollIntoView({ behavior: 'instant' }));
  const progress = page.locator('.screen-progress span');
  await page.waitForFunction(() => document.querySelector('.screen-progress span').getAnimations()[0]?.currentTime > 0);
  await page.waitForFunction(() => document.querySelector('.reading-progress').getBoundingClientRect().width > 0);
  await page.locator('#playback').click();
  assert.equal(await progress.evaluate(el => el.getAnimations()[0].playState), 'paused');
  await page.locator('#playback').click();
  // 跳到本轮结束，验证计时器和页签同步，不依赖测试机的渲染速度。
  await progress.evaluate(el => el.getAnimations()[0].finish());
  await page.locator('#tab-er[aria-selected=true]').waitFor();
  await page.locator('#tab-er').press('ArrowRight');
  assert.equal(await page.locator('#playback').getAttribute('aria-label'), '播放自动演示');
  for (const tab of await page.getByRole('tab').all()) {
    await tab.click();
    assert(await hasAnimation('figure:not([hidden]) .screen-highlight'), '每个页签都需要动态标注');
  }
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert(!(await hasAnimation('h1')));
  assert(!(await page.locator('.reading-progress').isVisible()));
  assert(!(await page.locator('figure:not([hidden]) .screen-highlight').isVisible()));
}

async function checkExamples(page) {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.locator('#theme').click();
  await page.getByRole('button', { name: '笔数' }).click();
  assert.equal(await page.locator('.donut strong').textContent(), '36');
  assert.equal(await page.locator('tbody tr:first-child td:last-child').textContent(), '58.3%');
  await page.getByRole('button', { name: '金额' }).click();
  assert.equal(await page.locator('.donut strong').textContent(), '6,988');
  assert.equal(await page.locator('tbody tr:first-child td:last-child').textContent(), '60.6%');
  for (const button of await page.locator('[data-shot]').all()) {
    await button.click();
    const src = await page.locator('dialog img').evaluate(async image => {
      await image.decode();
      return image.src;
    });
    const target = await button.getAttribute('data-shot');
    assert.match(src, /demo-light\//);
    assert.equal(src, await page.locator('#panel-' + target + ' img').evaluate(image => image.src));
    await page.keyboard.press('Escape');
  }
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

(async () => {
  const channel = process.env.DBFOLIO_TEST_BROWSER || 'msedge';
  const browser = channel === 'webkit' ? await webkit.launch() : await chromium.launch({ channel });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, reducedMotion: 'no-preference' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL('website/index.html').href);
    await checkMotion(page);
    await checkExamples(page);
    assert.deepEqual(errors, []);
    console.log('通过官网动效、轮播控制、减少动态效果、订单分析及场景原图检查');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
