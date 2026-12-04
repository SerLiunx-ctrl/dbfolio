const {chromium}=require(process.env.PLAYWRIGHT_MODULE || 'playwright'),assert=require('node:assert/strict');
(async()=>{const browser=await chromium.launch({channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge',headless:true});const errors=[];
try {for(const engine of ['mysql','postgres','sqlite'])for(const theme of ['light','dark','oled'])for(const zoom of [1,2]){
 const page=await browser.newPage({viewport:{width:1640,height:1100}});page.on('pageerror',e=>errors.push(e.message));await page.goto(`http://127.0.0.1:1425/tests/fixtures/dictionary.html?engine=${engine}&theme=${theme}&zoom=${zoom}`);
 const nav=page.getByRole('navigation',{name:'字典对象列表'});await nav.getByRole('button').nth(3).waitFor();assert.equal(await nav.getByRole('button').count(),4);
 const detail=page.getByRole('main',{name:'字典对象详情'});
 const splitter=page.getByRole('separator',{name:'调整字典对象列表宽度',exact:true});
 await splitter.waitFor();
 const listWidth=()=>nav.evaluate(e=>e.offsetWidth);
 const pointer=async(locator,delta)=>{
   await locator.scrollIntoViewIfNeeded();
   const hit=await locator.boundingBox();
   const x=hit.x+hit.width/2,y=hit.y+hit.height/2;
   await page.mouse.move(x,y);await page.mouse.down();
   await page.mouse.move(x+delta*zoom,y,{steps:8});
 };
 const initialListWidth=await listWidth();
 await pointer(splitter,48);await page.mouse.up();
 assert.equal(await listWidth(),initialListWidth+48);
 await pointer(splitter,-32);await page.waitForFunction(before=>document.querySelector('.dict-body > nav').offsetWidth<before,initialListWidth+48);
 await page.keyboard.press('Escape');await page.mouse.up();
 assert.equal(await listWidth(),initialListWidth+48);
 await splitter.press('ArrowLeft');assert.equal(await listWidth(),initialListWidth+38);
 const comment=detail.locator('.dict-fields tbody tr').first().locator('td').nth(6);
 const noteText=await comment.textContent();
 const commentResizer=detail.getByRole('separator',{name:'调整数据库注释列宽',exact:true});
 await commentResizer.scrollIntoViewIfNeeded();
 const commentWidth=()=>commentResizer.evaluate(e=>e.closest('th').offsetWidth);
 const beforeComment=await commentWidth();
 await pointer(commentResizer,-60);await page.mouse.up();
 assert(Math.abs(await commentWidth()-(beforeComment-60))<=1);
 assert.equal(await comment.getAttribute('title'),noteText);
 assert(await comment.evaluate(e=>getComputedStyle(e).whiteSpace==='nowrap'&&getComputedStyle(e).textOverflow==='ellipsis'&&e.scrollWidth>e.clientWidth));
 assert.equal(await comment.evaluate(e=>e.parentElement.offsetHeight),await comment.evaluate(e=>e.parentElement.nextElementSibling.offsetHeight));
 const scroller=detail.locator('.dict-detail-grid');
 if(zoom===2){
   assert(await scroller.evaluate(e=>e.scrollWidth>e.clientWidth));
   await scroller.evaluate(e=>{e.scrollLeft=e.scrollWidth;});
   assert(await scroller.evaluate(e=>e.scrollLeft>0));
 }
 await page.waitForFunction(e=>JSON.parse(window.settings.get('dw.schemaWidths.v1.'+e+'.dictionary-columns')??'{}').comment>0,engine);
 const resize=detail.getByRole('separator',{name:'调整默认值列宽',exact:true});const beforeWidth=await resize.evaluate(e=>{const table=e.closest('table');return e.closest('th').getBoundingClientRect().width/(table.getBoundingClientRect().width/table.offsetWidth);});await resize.press('Shift+ArrowRight');assert(Math.abs(Number(await resize.getAttribute('aria-valuenow'))-beforeWidth-50)<2);
 await page.getByRole('textbox',{name:'搜索数据字典',exact:true}).fill('业务字段');assert.equal(await nav.getByRole('button').count(),4);await page.getByRole('textbox',{name:'搜索数据字典',exact:true}).fill('');
 await detail.getByRole('combobox',{name:'当前对象业务分组',exact:true}).fill('用户模块');await detail.getByRole('textbox',{name:'当前对象本地业务说明',exact:true}).fill('本地业务说明 <script>不执行</script>');
 const cell=detail.getByRole('cell',{name:'本地说明 业务字段',exact:true});await cell.dblclick();await detail.getByRole('textbox',{name:'编辑说明 业务字段',exact:true}).fill('状态含义：0 禁用，1 正常');await page.keyboard.press('Control+s');await page.getByRole('status').filter({hasText:'已保存到本地'}).waitFor();
 await page.getByRole('combobox',{name:'业务分组筛选',exact:true}).selectOption(JSON.stringify('用户模块'));assert.equal(await nav.getByRole('button').count(),1);await page.getByRole('combobox',{name:'业务分组筛选',exact:true}).selectOption('all');
 await page.getByRole('checkbox',{name:'仅缺少说明',exact:true}).check();assert.equal(await nav.getByRole('button').count(),3);await page.getByRole('checkbox',{name:'仅缺少说明',exact:true}).uncheck();
 await detail.getByRole('tab',{name:'索引 1',exact:true}).click();await detail.getByText('idx_business',{exact:true}).waitFor();await detail.getByRole('tab',{name:'外键 1',exact:true}).click();await detail.getByText('CASCADE',{exact:true}).waitFor();await detail.getByRole('tab',{name:'对象定义',exact:true}).click();await page.locator('.monaco-editor').waitFor();await page.waitForFunction(()=>document.querySelector('.dict-detail-grid .monaco-editor')?.getBoundingClientRect().height>100);
 await page.getByRole('button',{name:'定位审计表',exact:true}).click();await detail.getByText('audit.users',{exact:true}).waitFor();
 await page.getByRole('textbox',{name:'搜索数据字典',exact:true}).fill('audit.users');await page.getByRole('combobox',{name:'字典导出范围',exact:true}).selectOption('filtered');
 for(const format of ['md','html','xlsx']){await page.getByRole('combobox',{name:'字典导出格式',exact:true}).selectOption(format);await page.getByRole('button',{name:'导出 1',exact:true}).click();await page.waitForFunction(n=>window.exports.length>=n,['md','html','xlsx'].indexOf(format)+1);}
 const exports=await page.evaluate(()=>window.exports);assert.equal(exports.length,3);for(const v of exports){assert.equal(v.document.entries.length,1);assert.equal(v.document.entries[0].meta.schema,'audit');assert.equal(v.document.engine,engine);assert.equal(v.document.database,'业务库');}
 await page.getByRole('textbox',{name:'搜索数据字典',exact:true}).fill('');await page.getByRole('combobox',{name:'字典导出范围',exact:true}).selectOption('loaded');
 await page.getByRole('button',{name:'选择对象',exact:true}).click();const picker=page.getByRole('dialog',{name:/选择字典对象/});await picker.getByRole('button',{name:'清空',exact:true}).click();await picker.getByRole('checkbox',{name:engine==='postgres'?'app.orders':'orders',exact:true}).check();await picker.getByRole('button',{name:'采集所选对象',exact:true}).click();await page.waitForFunction(()=>document.querySelectorAll('nav[aria-label="字典对象列表"]>button').length===1);await detail.getByText(engine==='postgres'?'app.orders':'orders',{exact:true}).waitFor();
 await page.evaluate(()=>{window.failSave=true;});await detail.getByRole('textbox',{name:'当前对象本地业务说明',exact:true}).fill('失败保留');await page.getByRole('button',{name:'保存说明',exact:true}).click();await page.getByRole('alert').filter({hasText:'模拟保存失败'}).waitFor();assert.equal(await detail.getByRole('textbox',{name:'当前对象本地业务说明',exact:true}).inputValue(),'失败保留');await page.evaluate(()=>{window.failSave=false;});await page.getByRole('button',{name:'废弃',exact:true}).click();assert.equal(await detail.getByRole('textbox',{name:'当前对象本地业务说明',exact:true}).inputValue(),'');
 await page.evaluate(()=>{window.partial=true;});await page.getByRole('button',{name:'刷新结构',exact:true}).click();await detail.getByRole('alert').filter({hasText:'没有读取权限'}).waitFor();const before=await page.evaluate(()=>window.exports.length);await page.getByRole('button',{name:'导出 1',exact:true}).click();await page.getByRole('alert').filter({hasText:'采集失败的对象'}).waitFor();assert.equal(await page.evaluate(()=>window.exports.length),before);
 await page.evaluate(()=>{window.partial=false;});await page.getByRole('button',{name:'刷新结构',exact:true}).click();await detail.getByRole('textbox',{name:'当前对象本地业务说明'}).waitFor();if(engine==='mysql'&&zoom===1)await page.screenshot({path:`.qa/dictionary45-${theme}.png`});
 console.log(`PASS ${engine}/${theme}/${zoom}: splitter, column drag, single-line text, search/group/notes/save, index/FK/DDL, focus, 3 export formats/range, failed save/discard, partial export guard`);await page.close();
 }
 const page=await browser.newPage();await page.goto('http://127.0.0.1:1425/tests/fixtures/dictionary.html?large');const picker=page.getByRole('dialog',{name:/选择字典对象/});await picker.waitFor();assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.command==='dictionary_collect').length),0);await picker.getByRole('textbox',{name:'搜索字典候选对象'}).fill('extra_1');await picker.getByRole('button',{name:'选择筛选结果',exact:true}).click();await picker.getByRole('button',{name:'采集所选对象',exact:true}).click();await page.getByRole('navigation',{name:'字典对象列表'}).getByRole('button').nth(10).waitFor();console.log('PASS large catalog: no automatic broad collection, filtered object selection');await page.close();assert.deepEqual(errors,[]);
 const wide=await browser.newPage();await wide.goto('http://127.0.0.1:1425/tests/fixtures/dictionary.html?wide');const panel=wide.getByRole('main',{name:'字典对象详情'});await panel.getByRole('button',{name:'下一页字段',exact:true}).waitFor();assert.equal(await panel.getByRole('row').count(),201);await panel.getByRole('button',{name:'下一页字段',exact:true}).click();await panel.getByRole('button',{name:'宽字段198',exact:true}).waitFor();await wide.getByRole('textbox',{name:'搜索数据字典',exact:true}).fill('宽字段498');await panel.getByRole('button',{name:'宽字段498',exact:true}).waitFor();assert.equal(await panel.getByRole('row').count(),2);await wide.getByRole('combobox',{name:'字典导出范围',exact:true}).selectOption('filtered');await wide.getByRole('button',{name:'导出 1',exact:true}).click();await wide.waitForFunction(()=>window.exports.length===1);assert.equal(await wide.evaluate(()=>window.exports[0].document.entries[0].meta.columns.length),501);await wide.close();console.log('PASS 501 fields: bounded page rendering, field search and complete-object export');
 const narrow=await browser.newPage({viewport:{width:720,height:1000}});
 await narrow.goto('http://127.0.0.1:1425/tests/fixtures/dictionary.html?zoom=2');
 await narrow.getByRole('navigation',{name:'字典对象列表'}).getByRole('button').first().waitFor();
 assert.equal(await narrow.getByRole('separator',{name:'调整字典对象列表宽度',exact:true}).count(),0);
 assert.equal(await narrow.locator('.dict-body').evaluate(e=>getComputedStyle(e).flexDirection),'column');
 assert(await narrow.locator('.dict-detail-grid').evaluate(e=>e.scrollWidth>e.clientWidth));
 await narrow.close();console.log('PASS narrow dictionary: stacked panels and scrollable field table');
}finally{await browser.close();}})().catch(e=>{console.error(e);process.exitCode=1;});
