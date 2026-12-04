const assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
(async()=>{
 const browser=await chromium.launch({channel: process.env.DBFOLIO_TEST_BROWSER || 'msedge',headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:720}}),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const choose=async(kind,draft=false)=>{
   await page.getByRole('tab',{name:new RegExp(kind==='structure'?'结构':kind==='indexes'?'索引':'外键')}).click();
   return page.getByRole('table',{name:kind==='structure'?(draft?'列草稿':'列信息'):kind==='indexes'?(draft?'索引草稿':'索引信息'):(draft?'外键草稿':'外键信息'),exact:true});
  };
  const drag=async(table,label,distance)=>{
   const handle=table.getByRole('separator',{name:`调整${label}列宽`,exact:true});
   await handle.scrollIntoViewIfNeeded();
   const th=table.getByRole('columnheader',{name:label,exact:true}),before=await th.boundingBox(),box=await handle.boundingBox();
   await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();
   await page.mouse.move(box.x+box.width/2+distance,box.y+box.height/2,{steps:8});await page.mouse.up();
   const after=await th.boundingBox();assert(Math.abs(after.width-before.width-distance)<4,`${label} 拖动距离准确：${before.width} -> ${after.width}`);
   assert.equal(await table.locator('thead th').count(),await table.getByRole('separator').count(),'每个表头都可调整');
   assert.equal(await table.locator('tbody tr').first().locator('td').count(),await table.locator('thead th').count());
   const index=await th.evaluate(e=>e.cellIndex),cell=await table.locator('tbody tr').first().locator('td').nth(index).boundingBox();
   assert(Math.abs(cell.width-after.width)<2,'表头与单元格对齐');
   assert.equal(await table.locator('tbody tr').first().locator('td').nth(index).evaluate(e=>getComputedStyle(e).overflowX),'hidden','内容不能越过相邻列');
   const scroll=await table.evaluate(e=>{let p=e.parentElement;while(p&&!['auto','scroll'].includes(getComputedStyle(p).overflowX))p=p.parentElement;return {exists:!!p,needed:!!p&&e.getBoundingClientRect().width>p.getBoundingClientRect().width,overflow:!!p&&p.scrollWidth>p.clientWidth};});
   assert(scroll.exists&&(!scroll.needed||scroll.overflow),'宽度超出容器时提供横向滚动');
   return {handle,th,after};
  };
  const toolbarActions = { structure: '删除表', indexes: '新建索引', foreignKeys: '添加外键' };
  const settlePanel = element => Promise.allSettled(element.parentElement.getAnimations().map(animation => animation.finished));
  const readToolbar = button => button.evaluate(element => {
   const toolbar = element.closest('.dw-data-toolbar');
   const style = getComputedStyle(toolbar);
   const outer = toolbar.getBoundingClientRect(), inner = element.getBoundingClientRect();
   return { padding: style.padding, gap: style.columnGap, border: style.borderBottom,
    buttonHeight: inner.height, toolbarHeight: outer.height, leftInset: inner.left - outer.left,
    rightInset: outer.right - inner.right };
  });
  const dataToolbar = page.locator('.dw-data-toolbar:not(.dw-schema-toolbar)');
  for (const width of [760, 1440]) {
   await page.setViewportSize({ width, height: 720 });
   await page.goto('http://127.0.0.1:1425/tests/fixtures/index-navigation.html?engine=mysql&tableStyles');
   for (const zoom of [1, 2]) {
    await page.evaluate(value => { document.body.style.zoom = String(value); }, zoom);
    await page.getByRole('tab', {name:'数据',exact:true}).click();
    await page.locator('.dw-data-surface .ag-row').first().waitFor();
    await dataToolbar.getByRole('button', {name:'提交',exact:true}).waitFor();
    await dataToolbar.evaluate(element => Promise.allSettled(element.parentElement.parentElement.getAnimations().map(animation => animation.finished)));
    const dataPrimary = dataToolbar.locator('.dw-table-list-toolbar-main');
    const dataActions = dataToolbar.locator('.dw-table-list-toolbar-actions');
    const dataAddStyle = await readToolbar(dataPrimary.getByRole('button', {name:'添加行',exact:true}));
    const dataLeadingStyle = await readToolbar(dataPrimary.getByRole('button', {name:'刷新数据',exact:true}));
    const dataCommitStyle = await readToolbar(dataActions.getByRole('button', {name:'提交',exact:true}));
    for (const [kind, label] of Object.entries(toolbarActions)) {
     const table = await choose(kind);
     await table.waitFor();
     const panel = page.locator('.dw-schema-panel').filter({ has: table });
     const toolbar = panel.locator('.dw-schema-toolbar');
     const scroll = panel.locator('.dw-schema-scroll').filter({ has: table });
     const primary = toolbar.locator('.dw-table-list-toolbar-main');
     const actions = toolbar.locator('.dw-table-list-toolbar-actions');
     const isStructure = kind === 'structure';
     const button = toolbar.getByRole('button', { name: label, exact: true });
     await button.waitFor();
     await panel.evaluate(settlePanel);
     if (isStructure) {
      for (const name of ['添加列', '刷新类型']) assert.equal(await primary.getByRole('button', { name, exact: true }).count(), 1);
      for (const name of ['废弃', '保存', '删除表']) assert.equal(await actions.getByRole('button', { name, exact: true }).count(), 1);
      assert.equal(await primary.getByRole('button', { name: label, exact: true }).count(), 0, '删除表仅出现在右侧操作组');
     } else {
      assert.equal(await panel.getByText(kind === 'indexes' ? '索引' : '外键', { exact: true }).count(), 0, '列表无重复标题');
      assert.equal(await primary.getByRole('button', { name: label, exact: true }).count(), 1, label + ' 在主操作组');
      assert.equal(await actions.getByRole('button', { name: label, exact: true }).count(), 0, label + ' 仅出现在主操作组');
     }
     const dimensions = await scroll.evaluate(element => {
      element.scrollLeft = 0;
      return { viewport: element.clientWidth, content: element.scrollWidth };
     });
     const bounds = await button.boundingBox();
     const panelBounds = await panel.boundingBox();
     const workbenchBounds = await page.locator('.dw-table-heading').boundingBox();
     const right = box => box.x + box.width;
     const scenario = label + ' / ' + width + 'px / ' + (zoom * 100) + '%';
     assert(Math.abs(right(panelBounds) - right(workbenchBounds)) < 2, scenario + ' 页签宽度跟随工作区');
     assert(bounds.x >= panelBounds.x && right(bounds) <= width, scenario + ' 按钮完整可见');
     const schemaStyle = await readToolbar(button);
     const dataStyle = isStructure ? dataCommitStyle : dataAddStyle;
     for (const key of ['padding', 'gap', 'border']) assert.equal(schemaStyle[key], dataStyle[key], scenario + ' 与数据页工具栏一致 ' + key);
     for (const key of ['buttonHeight', 'toolbarHeight']) {
      assert(Math.abs(schemaStyle[key] - dataStyle[key]) < 2, scenario + ' 与数据页工具栏一致 ' + key);
     }
     const inset = isStructure ? 'rightInset' : 'leftInset';
     const dataInset = isStructure ? dataCommitStyle.rightInset : dataLeadingStyle.leftInset;
     const panelInset = isStructure ? right(panelBounds) - right(bounds) : bounds.x - panelBounds.x;
     assert(Math.abs(schemaStyle[inset] - dataInset) < 2, scenario + ' 与数据页工具栏对齐 ' + inset);
     assert(Math.abs(panelInset - 10 * zoom) < 2, scenario + ' 按钮贴工具栏' + (isStructure ? '右' : '左') + '边');
     if (width === 760 || zoom === 2) {
      assert(dimensions.content > dimensions.viewport, scenario + ' 表格横向溢出并可滚动');
     }
     if (dimensions.content > dimensions.viewport) {
      const beforeTable = await table.boundingBox();
      const offset = await scroll.evaluate(element => {
       element.scrollLeft = element.scrollWidth;
       return element.scrollLeft;
      });
      const afterTable = await table.boundingBox();
      const afterButton = await button.boundingBox();
      assert(offset > 0 && afterTable.x < beforeTable.x, scenario + ' 表格向右滚动');
      assert(Math.abs(afterButton.x - bounds.x) < 1 && Math.abs(afterButton.y - bounds.y) < 1,
       scenario + ' 滚动前后按钮坐标：' + JSON.stringify([bounds, afterButton]));
     }
    }
    console.log('PASS 三个表结构页签工具栏与数据页一致、操作分组对齐及横向滚动：' + width + 'px / ' + (zoom * 100) + '%');
   }
  }
  await page.setViewportSize({ width: 1440, height: 720 });
  const tableAppearance = (surface, selectors) => surface.evaluate((root, selectors) => {
   const header = root.querySelector(selectors.header);
   const firstCell = root.querySelector(selectors.cell);
   const row = root.querySelector(selectors.row);
   const stripe = root.querySelector(selectors.stripe);
   const headerText = root.querySelector(selectors.headerText);
   const colorOverlay = color => {
    const probe = document.createElement('span');
    probe.style.backgroundImage = 'linear-gradient(' + color + ', ' + color + ')';
    document.body.appendChild(probe);
    const image = getComputedStyle(probe).backgroundImage;
    probe.remove();
    return image;
   };
   const fill = (element, pseudo) => {
    const style = getComputedStyle(element, pseudo);
    return style.backgroundImage === 'none' ? colorOverlay(style.backgroundColor) : style.backgroundImage;
   };
   const paintedBackground = element => {
    for (let current = element; current; current = current.parentElement) {
     const background = getComputedStyle(current).backgroundColor;
     if (background !== 'rgba(0, 0, 0, 0)' || current === root) return background;
    }
   };
   return { surface: paintedBackground(root), header: fill(header, selectors.headerPseudo), row: paintedBackground(row),
    stripe: stripe ? selectors.stripeToken ? colorOverlay(getComputedStyle(stripe).getPropertyValue(selectors.stripeToken)) : fill(stripe) : null,
    headerFont: getComputedStyle(headerText).fontSize, cellFont: getComputedStyle(firstCell).fontSize,
    headerHeight: header.getBoundingClientRect().height, rowHeight: row.getBoundingClientRect().height };
  }, selectors);
  for (const theme of ['light', 'dark', 'oled']) {
   await page.goto('http://127.0.0.1:1425/tests/fixtures/index-navigation.html?engine=mysql&tableStyles&theme=' + theme);
   await page.getByRole('tab', { name:'数据',exact:true }).click();
   const dataSurface = page.locator('.dw-data-surface .ag-root-wrapper');
   await dataSurface.locator('.ag-row[row-index="1"]').waitFor();
   const data = await tableAppearance(dataSurface, {
    header: '.ag-header-row', headerPseudo: '::after', headerText: '.ag-header-cell', cell: '.ag-cell',
    row: '.ag-row[row-index="0"]', stripe: '.ag-row[row-index="1"]', stripeToken: '--ag-odd-row-background-color',
   });
   for (const kind of Object.keys(toolbarActions)) {
    const table = await choose(kind);
    await table.waitFor();
    const surface = page.locator('.dw-schema-scroll').filter({ has: table });
    const styles = await tableAppearance(surface, {
     header: 'thead th', headerText: 'thead th', cell: 'tbody td', row: 'tbody tr', stripe: 'tbody tr:nth-child(2)',
    });
    const scenario = kind + ' / ' + theme;
    for (const key of ['surface', 'header', 'row', 'headerFont', 'cellFont']) {
     assert.equal(styles[key], data[key], scenario + ' 与数据页 ' + key + ' 一致');
    }
    if (styles.stripe !== null) assert.equal(styles.stripe, data.stripe, scenario + ' 行纹与数据页一致');
    assert(Math.abs(styles.headerHeight - data.headerHeight) <= 1, scenario + ' 表头高度与数据页一致');
    assert(styles.rowHeight >= data.rowHeight - 1, scenario + ' 数据行保留基本高度');
    if (kind === 'foreignKeys') assert(Math.abs(styles.rowHeight - data.rowHeight) <= 1, scenario + ' 常规外键行高度与数据页一致');
   }
   console.log('PASS 数据与结构/索引/外键的表头、表面、行纹和字号：' + theme);
  }
  for(const engine of ['mysql','postgres','sqlite'])for(const theme of ['light','dark','oled']){
   await page.goto(`http://127.0.0.1:1425/tests/fixtures/index-navigation.html?engine=${engine}&theme=${theme}`);
   for(const kind of ['structure','indexes','foreignKeys']){
    const table=await choose(kind);
    for(const zoom of [1,2]){
     await page.evaluate(z=>document.body.style.zoom=String(z),zoom);
     assert((await table.locator('thead tr').boundingBox()).height<=39*zoom,'表头保持数据页行高');
     const label=zoom===1?'名称':kind==='structure'?'注释':kind==='indexes'?'列':'引用';
     const {handle,th}=await drag(table,label,90);
     const value=Number(await handle.getAttribute('aria-valuenow'));
     await handle.focus();await page.keyboard.press('ArrowRight');
     assert.equal(Number(await handle.getAttribute('aria-valuenow')),value+10,'方向键按 CSS 像素调整');
     await page.keyboard.press('Home');
     assert(Number(await handle.getAttribute('aria-valuenow'))<value+10,'恢复默认');
     if(zoom===2&&theme==='dark')await page.screenshot({path:`.qa/schema-widths-${engine}-${kind}.png`});
     assert((await th.boundingBox()).width>0);
    }
   }
   await page.evaluate(()=>document.body.style.zoom='1');
   console.log(`PASS ${engine}/${theme}: 结构/索引/外键、双缩放、对齐、裁切、键盘恢复`);
  }
  for(const engine of ['mysql','postgres','sqlite']){
   await page.goto(`http://127.0.0.1:1425/tests/fixtures/index-navigation.html?engine=${engine}&draft`);
   for(const kind of ['structure','indexes','foreignKeys'])await drag(await choose(kind,true),'名称',70);
   const table=await choose('indexes',true);
   await table.getByRole('button',{name:'在结构中定位字段 名字.列"[]',exact:true}).click();
   await page.locator('.dw-column-located').waitFor();
   assert.equal(await page.evaluate(()=>window.tabs.getState().tabs[0].draft.columns.length),70,'调整不修改建表草稿');
   console.log(`PASS ${engine}: 三类草稿表、索引定位`);
  }
  await page.goto('http://127.0.0.1:1425/tests/fixtures/index-navigation.html?engine=mysql&readonly');
  let table=await choose('indexes');let {handle,th}=await drag(table,'名称',110);
  const saved=(await th.boundingBox()).width;
  await page.waitForFunction(()=>window.calls.some(c=>c.command==='settings_set'));
  await page.reload();table=await choose('indexes');th=table.getByRole('columnheader',{name:'名称',exact:true});
  await page.waitForFunction(expected=>Math.abs(document.querySelector('th[data-schema-column=name]').getBoundingClientRect().width-expected)<2,saved);
  handle=table.getByRole('separator',{name:'调整名称列宽',exact:true});
  await handle.scrollIntoViewIfNeeded();const box=await handle.boundingBox(),before=(await th.boundingBox()).width;
  const writes=await page.evaluate(()=>window.calls.filter(c=>c.command==='settings_set').length);
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+80,box.y+box.height/2,{steps:6});
  await handle.dispatchEvent('pointercancel',{pointerId:1,bubbles:true});await page.mouse.up();
  assert(Math.abs((await th.boundingBox()).width-before)<2,'取消恢复原宽度');
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>c.command==='settings_set').length),writes,'取消不保存');
  await handle.dblclick();assert.equal(Number(await handle.getAttribute('aria-valuenow')),260);
  await page.goto('http://127.0.0.1:1425/tests/fixtures/index-navigation.html?engine=postgres&late');
  table=await choose('indexes');const resized=await drag(table,'名称',90);
  const actual=(await resized.th.boundingBox()).width;
  await page.evaluate(()=>window.releaseWidths(JSON.stringify({name:900})));
  await page.waitForTimeout(100);assert(Math.abs((await resized.th.boundingBox()).width-actual)<2,'延迟设置不覆盖用户拖动');
  assert.equal(await page.evaluate(()=>window.calls.filter(c=>/^(ddl_|query_)/.test(c.command)).length),0,'只保存界面偏好');
  await page.goto('http://127.0.0.1:1425/tests/fixtures/index-navigation.html?engine=mysql&draft&holdSave');
  table=await choose('indexes',true);const pending=await drag(table,'名称',75),pendingWidth=(await pending.th.boundingBox()).width;
  await choose('structure',true);table=await choose('indexes',true);
  assert(Math.abs((await table.getByRole('columnheader',{name:'名称',exact:true}).boundingBox()).width-pendingWidth)<2,'保存未返回时切页仍保留列宽');
  await page.evaluate(()=>window.releaseSave());
  assert.deepEqual(errors,[]);
  console.log('PASS 列宽记忆、只读、取消、双击恢复、延迟偏好保护');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
