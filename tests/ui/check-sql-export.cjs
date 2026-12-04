const{chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright');const assert=require('node:assert/strict');
async function checkFilterLayout(page) {
  const filterSummary = page.getByText(/源数据筛选 · 0 条条件/);
  const filterSection = filterSummary.locator('xpath=ancestor::section[1]');
  const addCondition = page.getByRole('button', { name: '添加条件' });
  const sourceTable = page.getByLabel('筛选源表');
  const conjunction = page.getByLabel('条件组合');
  const advanced = page.getByText('高级选项', { exact: true });
  await addCondition.waitFor();
  assert.equal(await filterSection.getByRole('checkbox', { name: 'articles · 文章' }).count(), 1);
  async function assertSpacing() {
    const add = await addCondition.boundingBox();
    const table = await sourceTable.boundingBox();
    const match = await conjunction.boundingBox();
    assert(add.y >= Math.max(table.y + table.height, match.y + match.height) + 6, '添加条件应与下拉框留出间距');
  }
  await assertSpacing();
  const before = (await filterSummary.boundingBox()).y - (await filterSection.boundingBox()).y;
  await advanced.click();
  await page.getByLabel('每条 INSERT 最多行数').waitFor();
  const after = (await filterSummary.boundingBox()).y - (await filterSection.boundingBox()).y;
  assert(Math.abs(after - before) <= 1, '展开高级选项不能将左栏筛选推到下方');
  assert((await advanced.boundingBox()).x > (await filterSummary.boundingBox()).x, '宽屏保留两栏');
  await page.setViewportSize({ width: 500, height: 1000 });
  assert((await advanced.boundingBox()).y > (await filterSummary.boundingBox()).y, '窄屏按单栏排列');
  await assertSpacing();
  await addCondition.click();
  await page.getByLabel('筛选字段 1').waitFor();
  await page.getByRole('button', { name: '删除条件' }).click();
  await filterSummary.waitFor();
  await advanced.click();
  await page.setViewportSize({ width: 1100, height: 1000 });
  console.log('通过：SQL 导出条件间距、高级选项展开左栏稳定、窄屏布局及添加/删除条件');
}
(async()=>{const b=await chromium.launch({headless:true,channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge'});try{const p=await b.newPage({viewport:{width:1100,height:1000}}),errors=[];p.on('pageerror',e=>errors.push(e.message));await p.goto('http://localhost:1425/tests/fixtures/sql-export.html');await p.getByRole('button',{name:'文件',exact:true}).click();await p.getByRole('menuitem',{name:'导出 SQL 文件…',exact:true}).click();await p.getByRole('checkbox',{name:'articles · 文章'}).waitFor();assert(await p.getByRole('button',{name:'选择路径并导出'}).isDisabled());assert.equal(await p.getByRole('checkbox',{name:'view_articles'}).count(),0);await p.getByRole('checkbox',{name:'articles · 文章'}).check();await checkFilterLayout(p);await p.getByLabel('导出内容',{exact:true}).selectOption('structure');await p.getByRole('button',{name:'选择路径并导出'}).click();await p.getByText(/已导出 1 张表/).waitFor();let req=await p.evaluate(()=>window.calls.find(c=>c.command==='export_sql').args);assert.deepEqual(req.request.tables,['articles']);assert.equal(req.request.mode,'structure');assert.equal(req.originTabId,await p.evaluate(()=>window.tabs.getState().activeId));await p.getByRole('checkbox',{name:'整个数据库（全部表及对象）'}).check();await p.getByLabel('导出内容',{exact:true}).selectOption('both');await p.getByLabel('输出方式',{exact:true}).selectOption('split');await p.getByRole('checkbox',{name:/包含 DROP TABLE/}).check();assert(await p.getByRole('button',{name:'选择路径并导出'}).isDisabled());await p.getByRole('checkbox',{name:/我已确认/}).check();await p.getByRole('button',{name:'选择路径并导出'}).click();await p.getByText(/已导出 2 张表/).waitFor();req=await p.evaluate(()=>window.calls.filter(c=>c.command==='export_sql').at(-1).args);assert(req.request.allTables&&req.request.splitFiles&&req.request.dropTables);await p.getByLabel('导出内容',{exact:true}).selectOption('data');assert(!await p.getByRole('checkbox',{name:/包含 DROP TABLE/}).isChecked());assert(await p.getByRole('checkbox',{name:/包含 DROP TABLE/}).isDisabled());await p.screenshot({path:'.qa/sql-export-v146.png'});
for(const key of ['F5','Control+r','Control+Shift+r','Shift+F5'])await p.keyboard.press(key);assert.equal(await p.evaluate(()=>window.loads),1);await p.getByRole('checkbox',{name:'整个数据库（全部表及对象）'}).click({button:'right'});assert(await p.evaluate(()=>window.customMenu>0));const checks=await p.evaluate(()=>['F5','F11','F12'].every(key=>{const e=new KeyboardEvent('keydown',{key,cancelable:true,bubbles:true});document.body.dispatchEvent(e);return e.defaultPrevented;}));assert(checks);await p.keyboard.press('Control+p');assert.equal(await p.evaluate(()=>window.quickOpen),1);const prevented=await p.evaluate(()=>{const e=new MouseEvent('contextmenu',{bubbles:true,cancelable:true});document.querySelector('input[type=checkbox]').dispatchEvent(e);return e.defaultPrevented;});assert(prevented);assert.deepEqual(errors,[]);console.log('通过：MySQL 导出入口/范围/模式/路径/确认/独立页签与任务来源，刷新快捷键及复选框原生菜单拦截，应用事件继续传播');}finally{await b.close();}})().catch(e=>{console.error(e);process.exitCode=1});
