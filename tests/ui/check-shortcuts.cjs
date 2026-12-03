const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright'),assert=require('assert/strict'),fs=require('fs');

async function checkMac(page) {
  await page.addInitScript(() => {
    if (new URLSearchParams(location.search).has('macos')) {
      window.isTauri = true;
      Object.defineProperty(navigator, 'platform', { value: 'MacIntel' });
    }
  });
  await page.goto('http://127.0.0.1:1425/tests/fixtures/shortcuts.html?macos');
  const legacy = JSON.stringify({ save: 'Ctrl+Alt+S', quickOpen: '' });
  await page.evaluate(value => {
    localStorage.setItem('ui_shortcuts_v1', value);
    localStorage.removeItem('ui_shortcuts_macos_v2');
  }, legacy);
  await page.reload();
  const saveBinding = page.getByRole('textbox', { name: '保存当前编辑内容快捷键', exact: true });
  const executeBinding = page.getByRole('textbox', { name: '执行 SQL / 查询 / 命令快捷键', exact: true });
  const saveButton = page.getByRole('button', { name: '保存', exact: true });
  const discard = page.getByRole('button', { name: '废弃', exact: true });
  await page.waitForFunction(() => window.shortcuts.getState().loaded);
  assert.equal(await saveBinding.inputValue(), '⌃⌥S');
  assert.equal(await executeBinding.inputValue(), '⌘↩');
  assert.equal(await page.getByRole('textbox', { name: '快速打开快捷键', exact: true }).inputValue(), '未设置');

  await saveBinding.click();
  await saveBinding.press('Meta+Backspace');
  await page.getByRole('alert').filter({ hasText: '编辑器' }).waitFor();
  assert.equal(await saveBinding.inputValue(), '⌘⌫');
  await discard.click();
  await saveBinding.click();
  await saveBinding.press('Meta+q');
  await page.getByRole('alert').filter({ hasText: 'macOS' }).waitFor();
  assert(await saveButton.isDisabled());
  await discard.click();
  await saveBinding.click();
  await saveBinding.press('Meta+Shift+S');
  assert.equal(await saveBinding.inputValue(), '⇧⌘S');
  await saveButton.click();
  await page.getByRole('status').filter({ hasText: '立即生效' }).waitFor();
  assert.equal(await page.evaluate(() => localStorage.getItem('ui_shortcuts_v1')), legacy);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('ui_shortcuts_macos_v2')).save), 'Cmd+Shift+S');

  await page.getByRole('button', { name: '编辑工作区', exact: true }).click();
  const input = page.getByRole('textbox', { name: '编辑草稿', exact: true });
  await input.fill('Mac 中文草稿');
  const allowed = await input.evaluate(element => {
    const dispatch = options => element.dispatchEvent(new KeyboardEvent('keydown', {
      bubbles: true, cancelable: true, ...options,
    }));
    return [
      dispatch({ key: 'ArrowLeft', altKey: true }),
      dispatch({ key: 'u', ctrlKey: true }),
      dispatch({ key: 'r', metaKey: true }),
    ];
  });
  assert.deepEqual(allowed, [true, true, false]);
  await page.keyboard.press('Control+Alt+s');
  assert.equal(await page.evaluate(() => window.saved.length), 0);
  await page.keyboard.press('Meta+Shift+S');
  await page.waitForFunction(() => window.saved.length === 1);
  assert.equal(await page.evaluate(() => window.saved[0]), 'Mac 中文草稿');
  assert.equal(await page.evaluate(() => window.transactions), 0);
  await page.keyboard.press('Meta+Enter');
  assert.equal(await page.evaluate(() => window.commands), 1);

  await page.getByRole('button', { name: '切换数据库草稿', exact: true }).click();
  await input.fill('Mac 数据库修改');
  await page.keyboard.press('Meta+Shift+S');
  await page.getByRole('dialog').waitFor();
  assert.equal(await page.evaluate(() => window.saved.length), 1);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.waitForFunction(() => window.saved.length === 2);
  assert.equal(await page.evaluate(() => window.transactions), 0);

  await page.reload();
  await page.waitForFunction(() => window.shortcuts.getState().loaded);
  assert.equal(await saveBinding.inputValue(), '⇧⌘S');
  await page.getByRole('button', { name: '恢复保存当前编辑内容默认快捷键', exact: true }).click();
  assert.equal(await saveBinding.inputValue(), '⌘S');
  console.log('PASS macOS Command defaults and dispatch, legacy Control migration, custom persistence, reserved combinations and safe reset');
}
(async()=>{const b=await chromium.launch({channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge',headless:true});const p=await b.newPage({viewport:{width:1800,height:1100}}),errors=[];p.on('pageerror',e=>errors.push(e.message));
try{for(const theme of ['light','dark','oled'])for(const zoom of [1,2]){await p.goto(`http://127.0.0.1:1425/tests/fixtures/shortcuts.html?theme=${theme}&zoom=${zoom}`);await p.evaluate(()=>localStorage.clear());await p.reload();const field=p.getByRole('textbox',{name:'保存当前编辑内容快捷键',exact:true});await field.waitFor();await field.click();await field.press('Control+Alt+s');assert.equal(await field.inputValue(),'Ctrl+Alt+S');await p.getByRole('button',{name:'保存',exact:true}).click();await p.getByRole('status').filter({hasText:'立即生效'}).waitFor();await p.getByRole('button',{name:'编辑工作区',exact:true}).click();await p.getByRole('textbox',{name:'编辑草稿',exact:true}).fill('中文草稿');await p.keyboard.press('Control+s');assert.equal(await p.evaluate(()=>window.saved.length),0);await p.keyboard.press('Control+Alt+s');await p.waitForFunction(()=>window.saved.length===1);assert.equal(await p.evaluate(()=>window.saved[0]),'中文草稿');assert.equal(await p.evaluate(()=>window.transactions),0);
await p.getByRole('button',{name:'快捷键设置',exact:true}).click();await p.reload();assert.equal(await p.getByRole('textbox',{name:'保存当前编辑内容快捷键',exact:true}).inputValue(),'Ctrl+Alt+S');if(zoom===1)await p.screenshot({path:'.qa/shortcuts-'+theme+'.png'});console.log('PASS '+theme+' '+zoom+' editable bindings, immediate dispatch, old binding disabled, persistence, active save and transaction exclusion');}
let field=p.getByRole('textbox',{name:'保存当前编辑内容快捷键',exact:true});await field.click();await field.press('Control+p');await p.getByRole('alert').filter({hasText:'相同按键'}).waitFor();assert(await p.getByRole('button',{name:'保存',exact:true}).isDisabled());await p.getByRole('button',{name:'废弃',exact:true}).click();await field.click();await field.press('Alt+F4');await p.getByRole('alert').filter({hasText:'Windows 保留'}).waitFor();await p.getByRole('button',{name:'废弃',exact:true}).click();await field.click();await field.press('Control+c');await p.getByRole('alert').filter({hasText:'编辑器'}).waitFor();await p.getByRole('button',{name:'废弃',exact:true}).click();await field.click();await field.press('Control+Alt+x');await p.evaluate(()=>window.failSave=true);await p.getByRole('button',{name:'保存',exact:true}).click();await p.getByRole('alert').filter({hasText:'模拟写入失败'}).waitFor();assert.equal(await p.evaluate(()=>window.shortcuts.getState().bindings.save),'Ctrl+Alt+S');await p.evaluate(()=>window.failSave=false);await p.getByRole('button',{name:'废弃',exact:true}).click();
await p.getByRole('button',{name:'编辑工作区',exact:true}).click();await p.getByRole('button',{name:'切换数据库草稿',exact:true}).click();await p.getByRole('textbox',{name:'编辑草稿',exact:true}).fill('数据库修改');await p.keyboard.press('Control+Alt+s');await p.getByRole('dialog').waitFor();assert.equal(await p.evaluate(()=>window.saved.length),0);assert.equal(await p.evaluate(()=>window.guard.getState().request.entries.length),1);assert.equal(await p.evaluate(()=>window.guard.getState().request.entries[0].kind),undefined);await p.getByRole('button',{name:'保存',exact:true}).click();await p.waitForFunction(()=>window.saved.length===1);assert.equal(await p.evaluate(()=>window.transactions),0);console.log('PASS duplicate/reserved/editor conflicts, failed persistence retained, database confirmation and transaction guard');assert.deepEqual(errors,[]);
await checkMac(p);
assert.deepEqual(errors, []);
}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1});
