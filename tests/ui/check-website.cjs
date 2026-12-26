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

async function checkLanguages(browser) {
  const root = pathToFileURL('website/index.html').href;
  const page = await browser.newPage({ locale: 'en-US', reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(root + '?from=docs#analysis');
  await page.locator('html[lang="en"]').waitFor();
  assert.match(page.url(), /en\.html\?from=docs#analysis$/);
  async function verifyEnglishScreenshots(theme) {
    const images = page.locator('.screens figure img');
    assert.equal(await images.count(), 7);
    for (const image of await images.all()) {
      const shot = await image.evaluate(async img => {
        await img.decode();
        return { url: img.src, full: img.closest('a').href, size: [img.naturalWidth, img.naturalHeight] };
      });
      assert.ok(shot.url.includes('/assets/en/' + theme + '/'), shot.url);
      assert.equal(shot.full, shot.url);
      assert.deepEqual(shot.size, [1440, 860]);
    }
  }
  await verifyEnglishScreenshots('demo');
  assert.equal(await page.locator('#theme').getAttribute('aria-label'), 'Switch to light theme');
  await page.locator('#theme').click();
  await verifyEnglishScreenshots('demo-light');
  assert.equal(await page.locator('#theme').getAttribute('aria-label'), 'Switch to dark theme');
  assert.equal(await page.locator('#playback').getAttribute('aria-label'), 'Play slideshow');
  assert.equal(await page.locator('.sql-bar span').textContent(), '2 of 3 selected');
  for (const box of await page.getByRole('checkbox').all()) await box.uncheck();
  assert.equal(await page.locator('.example pre').textContent(), '-- No changes selected');
  await page.getByRole('button', { name: 'Count' }).click();
  assert.match(await page.locator('.report-view p').textContent(), /21 orders.*58\.3%/);
  await page.getByRole('button', { name: 'Value' }).click();
  assert.match(await page.locator('.report-view p').textContent(), /60\.6% of total value/);
  const releases = () => page.locator('a[href*="/releases/"]').evaluateAll(links => links.map(link => link.href));
  const enReleases = await releases();
  const base = 'https://github.com/SerLiunx-ctrl/dbfolio/releases/';
  const windowsTag = await page.locator('.update').getAttribute('href');
  const version = windowsTag.slice((base + 'tag/v').length);
  assert.match(version, /^\d+\.\d+\.\d+$/, 'Windows 入口应指向正式版');
  const winPath = base + 'download/v' + version + '/DBFolio_' + version + '_windows_x64_';
  assert.equal(await page.locator('.choices .windows').getAttribute('href'), winPath + 'setup.exe');
  const win = page.locator('.platforms article').first();
  assert.deepEqual(await win.locator('a').evaluateAll(links => links.map(link => link.href)), [
    winPath + 'setup.exe', winPath + 'portable.zip', base + 'tag/v' + version,
  ]);
  assert.match(await win.locator('.note').textContent(), /English or Simplified Chinese/);
  const mac = page.locator('.platforms article').last();
  const dmg = await page.locator('.choices .mac').getAttribute('href');
  assert.match(dmg, /_macos_arm64_setup\.dmg$/);
  assert.deepEqual(await mac.locator('.buttons a').evaluateAll(links => links.map(link => link.href)), [
    dmg, dmg.replace(/setup\.dmg$/, 'app.zip'),
  ]);
  const enHTML = await page.evaluate(() => {
    const root = document.documentElement.cloneNode(true);
    root.querySelector('#language').remove();
    return root.outerHTML;
  });
  assert.doesNotMatch(enHTML, /\p{Script=Han}/u);
  for (const width of [1440, 1121, 961, 800, 466, 375, 320]) {
    await page.setViewportSize({ width, height: 820 });
    assert(await page.locator('#language').isVisible());
    const overflow = await page.evaluate(() => {
      const elements = document.querySelectorAll('html, .bar, .report-data, .report-head, .example, .tabs button, .meta, .choices');
      return [...elements].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className || el.tagName);
    });
    assert.deepEqual(overflow, [], '英文官网存在布局溢出 ' + width);
  }
  await page.locator('#menu').click();
  await page.locator('#nav a[href="#features"]').click();
  await page.locator('#language').click();
  await page.locator('html[lang="zh-CN"]').waitFor();
  assert.match(page.url(), /index\.html\?from=docs&lang=zh-CN#features$/);
  assert.deepEqual(await releases(), enReleases);
  assert.match(await win.locator('.note').textContent(), /简体中文和英语/);
  await page.goto(root);
  assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
  await page.locator('#language').click();
  await page.locator('html[lang="en"]').waitFor();
  assert.deepEqual(errors, []);
  await page.close();
  const noJS = await browser.newPage({ javaScriptEnabled: false, locale: 'zh-CN' });
  await noJS.goto(pathToFileURL('website/en.html').href);
  assert.match(await noJS.title(), /Desktop database workbench/);
  assert.equal(await noJS.locator('#features article').count(), 9);
  await noJS.locator('#language').click();
  assert.equal(await noJS.locator('html').getAttribute('lang'), 'zh-CN');
  await noJS.close();
}

(async () => {
  const channel = process.env.DBFOLIO_TEST_BROWSER || 'msedge';
  const browser = channel === 'webkit' ? await webkit.launch() : await chromium.launch({ channel });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 }, locale: 'zh-CN', reducedMotion: 'no-preference' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL('website/index.html').href);
    await checkMotion(page);
    await checkExamples(page);
    await checkLanguages(browser);
    assert.deepEqual(errors, []);
    console.log('通过官网双语切换、英文静态页面与响应式布局、动效、轮播控制、减少动态效果、订单分析及场景原图检查');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
