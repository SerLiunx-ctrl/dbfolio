const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const fixtureUrl = 'http://127.0.0.1:1425/tests/fixtures/connection-home.html?empty';
const providerSelector = '#root > .fui-FluentProvider';
const paletteStyles = ['ocean', 'forest', 'sand', 'lavender', 'slate', 'rose'];
const defaultStyles = ['classic', 'aurora', 'studio'];

async function openApp(browser, platform, solidWindow) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
  await page.addInitScript(({ platform, solidWindow }) => {
    Object.defineProperty(navigator, 'platform', { value: platform, configurable: true });
    if (solidWindow) window.__DBFOLIO_SOLID_WINDOW__ = true;
  }, { platform, solidWindow });
  await page.goto(fixtureUrl);
  await page.getByRole('heading', { name: '最近会话' }).waitFor();
  await page.waitForFunction(() => window.homeFixture.appearanceLoaded());
  return page;
}

async function chooseAppearance(page, style, mode, dark) {
  await page.evaluate(({ style, mode }) => window.homeFixture.setAppearance(style, mode), { style, mode });
  await page.waitForFunction(({ providerSelector, style, mode, dark }) => {
    const provider = document.querySelector(providerSelector);
    return provider?.dataset.style === style
      && provider.dataset.colorMode === (dark ? 'dark' : 'light')
      && document.documentElement.dataset.oled === String(mode === 'oled');
  }, { providerSelector, style, mode, dark });
}

async function readBackdrop(page) {
  return page.locator(providerSelector).evaluate(element => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    function rgba(color) {
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = 'transparent';
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    }
    const bounds = element.getBoundingClientRect();
    return {
      color: rgba(getComputedStyle(element).backgroundColor),
      palette: rgba(getComputedStyle(document.documentElement).getPropertyValue('--dw-palette-canvas').trim()),
      fullViewport: bounds.left <= 0 && bounds.top <= 0
        && bounds.right >= window.innerWidth && bounds.bottom >= window.innerHeight,
    };
  });
}

async function checkSolidFallback(browser) {
  const page = await openApp(browser, 'Win32', true);
  try {
    for (const style of [...defaultStyles, ...paletteStyles]) {
      for (const mode of ['light', 'dark']) {
        await chooseAppearance(page, style, mode, mode === 'dark');
        const { color, palette, fullViewport } = await readBackdrop(page);
        assert.equal(color[3], 255, style + ' ' + mode + ' 的窗口底色应不透明');
        assert.deepEqual(color, palette, style + ' ' + mode + ' 的窗口底色应跟随主题');
        assert.ok(fullViewport, '窗口底色覆盖整个应用，包括标题栏和状态栏');
      }
      await chooseAppearance(page, style, 'oled', true);
      assert.deepEqual((await readBackdrop(page)).color, [0, 0, 0, 255], style + ' OLED 保持纯黑不透明');
    }
    await chooseAppearance(page, 'classic', 'system', false);
    const light = await readBackdrop(page);
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(selector => document.querySelector(selector)?.dataset.colorMode === 'dark', providerSelector);
    const dark = await readBackdrop(page);
    assert.equal(light.color[3], 255);
    assert.equal(dark.color[3], 255);
    assert.notDeepEqual(light.color, dark.color, '跟随系统时应该同时更新不透明底色');
  } finally {
    await page.close();
  }
}

async function checkExistingBackdrop(browser, platform) {
  const page = await openApp(browser, platform, false);
  try {
    for (const mode of ['light', 'dark']) {
      await chooseAppearance(page, 'aurora', mode, mode === 'dark');
      assert.equal((await readBackdrop(page)).color[3], 0, platform + ' ' + mode + ' 保留默认风格原有材质');
    }
    await chooseAppearance(page, 'forest', 'light', false);
    assert.equal((await readBackdrop(page)).color[3], 255, platform + ' 自定义配色原有底色保持');
    await chooseAppearance(page, 'classic', 'oled', true);
    assert.deepEqual((await readBackdrop(page)).color, [0, 0, 0, 255], platform + ' OLED 保持纯黑不透明');
  } finally {
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({
    channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge',
    headless: true,
  });
  try {
    await checkSolidFallback(browser);
    console.log('PASS Win10 窗口回退覆盖 9 种配色、亮色 / 暗色 / OLED 与系统主题实时切换');
    await checkExistingBackdrop(browser, 'Win32');
    await checkExistingBackdrop(browser, 'MacIntel');
    console.log('PASS Win11 / macOS 原有背景、自定义配色与 OLED 行为保留');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});