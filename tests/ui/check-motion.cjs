const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');

async function checkSpinners(page, mode) {
  const spinners = page.locator('.fui-Spinner__spinner');
  assert.equal(await spinners.count(), 3);
  for (const spinner of await spinners.all()) {
    const styles = await spinner.evaluate(element => {
      const { animationName, animationDuration, animationIterationCount, animationPlayState } = getComputedStyle(element);
      return { animationName, animationDuration, animationIterationCount, animationPlayState };
    });
    if (mode === 'off') {
      assert.equal(styles.animationName, 'none');
      assert.equal(await spinner.evaluate(element => element.getAnimations({ subtree: true }).length), 0);
      continue;
    }
    assert.notEqual(styles.animationName, 'none');
    assert.equal(styles.animationIterationCount, 'infinite');
    assert.equal(styles.animationPlayState, 'running');
    if (mode === 'reduced') {
      assert.equal(styles.animationName, 'dw-status-spin');
      assert.equal(styles.animationDuration, '2.8s');
    } else {
      assert.notEqual(styles.animationName, 'dw-status-spin');
    }
    await spinner.evaluate(async element => {
      const initial = getComputedStyle(element).transform;
      for (let frame = 0; frame < 2; frame++) await new Promise(requestAnimationFrame);
      if (getComputedStyle(element).transform === initial) throw Error('Loading ring did not rotate');
    });
  }
}

async function main() {
  const browser = await chromium.launch({ channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge', headless: true });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const modeReady = mode => page.waitForFunction(value => document.documentElement.dataset.motion === value, mode);
    const motionOptions = page.getByRole('radiogroup', { name: '界面动效' });
    const selectMode = name => motionOptions.getByRole('radio', { name, exact: true }).check();
    const menuAnimation = () => page.getByTestId('menu').evaluate(element => getComputedStyle(element).animationName);

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('http://localhost:1425/tests/fixtures/motion.html');
    await modeReady('reduced');
    assert.equal(await menuAnimation(), 'dw-motion-fade');
    await checkSpinners(page, 'reduced');

    await selectMode('完整');
    await modeReady('full');
    assert.equal(await menuAnimation(), 'dw-motion-menu');
    await checkSpinners(page, 'full');

    await selectMode('关闭动效');
    await modeReady('off');
    assert.equal(await menuAnimation(), 'none');
    await checkSpinners(page, 'off');
    assert.equal(await page.evaluate(() => window.saved.ui_motion), 'off');
    await page.evaluate(async () => {
      window.store.setState({ motionMode: 'full' });
      await window.store.getState().load();
    });
    await modeReady('off');

    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await checkSpinners(page, 'off');
    await selectMode('减弱');
    await modeReady('reduced');
    await checkSpinners(page, 'reduced');

    await selectMode('跟随系统');
    await modeReady('full');
    await checkSpinners(page, 'full');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await modeReady('reduced');
    await checkSpinners(page, 'reduced');
    assert.deepEqual(errors, []);
    console.log('PASS regular, button and tab spinners, reduced motion and off preferences');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
