const fs=require('node:fs'),assert=require('node:assert/strict');const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');

async function checkViewWriteIsolation(page) {
 const hideA = page.getByRole('button', { name: '隐藏视图 dbA', exact: true });
 const showA = page.getByRole('button', { name: '显示视图 dbA', exact: true });
 const hideB = page.getByRole('button', { name: '隐藏视图 dbB', exact: true });
 const showB = page.getByRole('button', { name: '显示视图 dbB', exact: true });
 const flush = async saved => {
  await page.waitForFunction(() => window.pendingViewWrites.length === 1);
  await page.evaluate(result => window.pendingViewWrites.shift()(result), saved);
 };

 const otherColor = await hideB.evaluate(element => getComputedStyle(element).color);
 await hideA.click();
 await page.waitForFunction(() => window.pendingViewWrites.length === 1);
 assert.equal(await hideA.getAttribute('aria-busy'), 'true');
 assert(await hideA.isEnabled(), 'dbA keeps its appearance while saving');
 assert(await hideB.isEnabled(), 'dbB remains clickable while dbA is saving');
 assert.equal(await hideB.getAttribute('aria-busy'), null);
 assert.equal(await hideB.evaluate(element => getComputedStyle(element).color), otherColor);

 // Repeated clicks on the saving database coalesce, while other databases can queue a write.
 await hideA.click();
 await hideB.click();
 assert.equal(await hideB.getAttribute('aria-busy'), 'true');
 assert.equal(await page.evaluate(() => window.pendingViewWrites.length), 1);
 await flush(true);
 await showA.waitFor();
 await flush(false);
 await page.locator('button[aria-label="隐藏视图 dbB"]:not([aria-busy])').waitFor();
 assert.equal(await page.evaluate(() => window.calls.filter(call =>
  call.command === 'settings_set' && call.args.key === 'explorer_hidden_views_v1').length), 2);
 assert.equal(await showA.getAttribute('aria-pressed'), 'false');
 assert.equal(await hideB.getAttribute('aria-pressed'), 'true');
 assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('fixture.explorer_hidden_views_v1'))),
  { '["s","dbA"]': true });

 // A failed write is retryable and neither retry nor reversal can overwrite dbA's saved state.
 await page.evaluate(() => { window.deferViewWrites = false; });
 await hideB.click();
 await showB.waitFor();
 await showB.click();
 await hideB.waitFor();
 assert.equal(await showA.getAttribute('aria-pressed'), 'false');
}

(async()=>{const out='.qa/views48-ui';fs.mkdirSync(out,{recursive:true});const browser=await chromium.launch({channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge',headless:true});const results=[];try{
for(const engine of ['mysql','postgres','sqlite'])for(const theme of ['light','dark','oled'])for(const zoom of [1,2]){const page=await browser.newPage({viewport:{width:1920,height:1200}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(`http://127.0.0.1:1425/tests/fixtures/view-adaptation.html?engine=${engine}&theme=${theme}&zoom=${zoom}`);await page.locator('.dw-workspace-tab svg[aria-label="视图"]').waitFor();await page.locator('.ag-row').first().waitFor();
assert.equal(await page.getByRole('tab',{name:/^索引|^外键/}).count(),0);for(const name of ['添加行','删除行','粘贴','提交','放弃修改','数据生成','查看关联'])assert.equal(await page.getByRole('button',{name,exact:true}).count(),0,name);assert.equal(await page.getByRole('button',{name:'触发器',exact:true}).count(),engine==='mysql'?0:1);
await page.getByRole('tab',{name:/^结构/}).click();const columns=page.locator('.dw-view-columns');await columns.getByRole('table').waitFor();for(const name of ['默认值','自动增长','无符号','ON UPDATE','键','操作'])assert.equal(await columns.getByRole('columnheader',{name,exact:true}).count(),0);assert.equal(await columns.locator('input,select,textarea,button').count(),0);await columns.getByRole('cell',{name:'host',exact:true}).dblclick();assert.equal(await columns.locator('input').count(),0);assert.notEqual(await columns.getByRole('cell',{name:'host',exact:true}).evaluate(e=>getComputedStyle(e).color),await columns.getByRole('cell',{name:'used_bytes',exact:true}).evaluate(e=>getComputedStyle(e).color));
await page.getByRole('tab',{name:'信息',exact:true}).click();const info=page.locator('.dw-table-info');await info.getByText('列数',{exact:true}).waitFor();for(const label of ['索引数','外键数','主键','自增','引擎','字符集','排序规则','行数（估算）','存储','时间'])assert.equal(await info.getByText(label,{exact:true}).count(),0,label);
await page.getByRole('tab',{name:'DDL',exact:true}).click();await page.locator('.monaco-editor').first().waitFor();if(theme==='dark'&&zoom===1)await page.screenshot({path:`${out}/${engine}-view.png`});
const branch=page.locator('[data-fui-tree-item-value="db:dbA"]');await branch.locator('.fui-TreeItemLayout__expandIcon').first().click();const tree=page.getByRole('group',{name:'dbA 对象',exact:true});if(engine==='postgres')await tree.getByText('public',{exact:true}).click();await tree.getByText('item_view',{exact:true}).waitFor();await page.locator('.dw-workspace-tab').filter({hasText:'item_view'}).first().click();const active=await page.evaluate(()=>window.tabs.getState().activeId);await page.getByRole('button',{name:'隐藏视图 dbA',exact:true}).click();await page.getByRole('button',{name:'显示视图 dbA',exact:true}).waitFor();assert.equal(await tree.getByText('item_view',{exact:true}).count(),0);assert.equal(await page.evaluate(()=>window.tabs.getState().activeId),active);assert.equal(await branch.getAttribute('aria-expanded'),'true');await tree.getByText('item_table',{exact:true}).waitFor();
const refreshBefore=await page.evaluate(()=>window.calls.filter(c=>c.command==='meta_tables'&&c.args.database==='dbA').length);await page.getByRole('button',{name:'刷新对象 dbA',exact:true}).click();await page.waitForFunction(before=>window.calls.filter(c=>c.command==='meta_tables'&&c.args.database==='dbA').length>before,refreshBefore);assert.equal(await page.evaluate(()=>window.tabs.getState().activeId),active);assert.equal(await branch.getAttribute('aria-expanded'),'true');
assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.command==='ddl_apply'||c.command==='grid_commit'||c.command==='meta_column_types').length),0);assert.deepEqual(errors,[]);results.push({engine,theme,zoom,passed:true});await page.close();}
for(const initial of ['indexes','foreignKeys']){const page=await browser.newPage();await page.goto(`http://127.0.0.1:1425/tests/fixtures/view-adaptation.html?initial=${initial}`);await page.locator('.dw-view-columns').waitFor();assert.equal(await page.getByRole('tab',{name:/^索引|^外键/}).count(),0);await page.close();}
for(const engine of ['mysql','postgres','sqlite']){const page=await browser.newPage();await page.goto(`http://127.0.0.1:1425/tests/fixtures/view-adaptation.html?engine=${engine}&table`);await page.getByRole('button',{name:'添加行',exact:true}).waitFor();await page.getByRole('tab',{name:/^索引/}).waitFor();await page.getByRole('tab',{name:/^外键/}).waitFor();assert.equal(await page.locator('.dw-workspace-tab svg[aria-label="视图"]').count(),0);await page.close();}
const page=await browser.newPage({viewport:{width:1500,height:1000}});await page.goto('http://127.0.0.1:1425/tests/fixtures/view-adaptation.html?engine=postgres&materialized&initial=indexes&deferViewWrites');await page.getByRole('tab',{name:/^索引/}).waitFor();await page.getByText('idx_host',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'新建索引',exact:true}).count(),0);assert.equal(await page.getByRole('tab',{name:/^外键/}).count(),0);
for(const db of ['dbA','dbB'])await page.getByRole('treeitem').filter({has:page.getByRole('button',{name:'隐藏视图 '+db,exact:true})}).first().locator('.fui-TreeItemLayout__expandIcon').first().click();await checkViewWriteIsolation(page);await page.getByRole('group',{name:'dbB 对象',exact:true}).getByText('public',{exact:true}).click();await page.getByRole('group',{name:'dbB 对象',exact:true}).getByText('item_view',{exact:true}).waitFor();await page.reload();await page.getByRole('button',{name:'显示视图 dbA',exact:true}).waitFor();await page.getByRole('button',{name:'隐藏视图 dbB',exact:true}).waitFor();await page.getByRole('button',{name:'新建查询 dbA',exact:true}).click();await page.waitForFunction(()=>window.tabs.getState().tabs.find(t=>t.id===window.tabs.getState().activeId)?.kind==='query');assert.equal(await page.evaluate(()=>window.tabs.getState().tabs.find(t=>t.id===window.tabs.getState().activeId).database),'dbA');await page.close();
fs.writeFileSync(out+'/result.json',JSON.stringify({matrix:results,legacyFallback:true,tableRegression:true,materialized:true,scopePersistence:true,viewWriteIsolation:true,queryShortcut:true,passed:true},null,2));console.log('PASS 18 组视图适配、三引擎表回归、旧页签纠正、PG 物化索引、数据库行快捷操作、显隐持久化及保存隔离');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1});
