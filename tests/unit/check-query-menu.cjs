const assert = require('node:assert/strict');
const { load } = require('./load-ts.cjs');
const fs = require('node:fs');
const vm = require('node:vm');
const { registerQueryActions } = load('src/features/query/queryActions.ts');
const definitions=[],calls=[];let disposed=0;
const menu=registerQueryActions({addAction(action){definitions.push(action);return {dispose(){disposed++;}};}},{runCurrent:()=>calls.push('current'),runSelection:()=>calls.push('selection'),format:()=>calls.push('format'),aiFormat:()=>calls.push('aiFormat'),aiOptimize:()=>calls.push('aiOptimize'),aiExplain:()=>calls.push('aiExplain'),save:()=>calls.push('save'),history:()=>calls.push('history')});
definitions.find(a=>a.id==='dw-run-selection').run();
assert.deepEqual(calls,['selection'],'选中执行不能调用当前语句执行');
assert.match(definitions.find(a=>a.id==='dw-run-selection').precondition,/editorHasSelection/);
assert.match(definitions.find(a=>a.id==='dw-run-current').precondition,/dwQueryIdle/);
definitions.find(a=>a.id==='dw-run-current').run();assert.deepEqual(calls,['selection','current']);
assert.ok(definitions.every(a=>/[\u4e00-\u9fff]/.test(a.label)&&a.contextMenuGroupId));
for(const [id,expected] of [['dw-ai-format','aiFormat'],['dw-ai-optimize','aiOptimize']]){const action=definitions.find(a=>a.id===id);assert.match(action.precondition,/editorHasSelection/);action.run();assert.equal(calls.at(-1),expected);}
definitions.find(a=>a.id==='dw-ai-explain').run();
assert.equal(calls.at(-1),'aiExplain');
assert.equal(definitions.find(a=>a.id==='dw-ai-explain').precondition,undefined,'未选中时也可以解释当前语句');
menu.dispose();assert.equal(disposed,definitions.length);
// 用同一套动作注册英文菜单，操作顺序、快捷条件和清理行为必须保留。
load('src/i18n.ts').configureLanguage('en', 'en', load('src/i18n/en.ts').default);
const english = [];
let englishDisposed = 0;
const englishMenu = registerQueryActions({
  addAction(action) {
    english.push(action);
    return { dispose() { englishDisposed++; } };
  },
}, {});
const behavior = ({ id, precondition, contextMenuGroupId, contextMenuOrder }) =>
  ({ id, precondition, contextMenuGroupId, contextMenuOrder });
assert.deepEqual(english.map(behavior), definitions.map(behavior));
assert(english.every(action => /[A-Za-z]/.test(action.label) && !/\p{Script=Han}/u.test(action.label)));
assert.match(english.find(action => action.id === 'dw-run-current').label, /current statement/i);
englishMenu.dispose();
assert.equal(englishDisposed, definitions.length);
const locale={};vm.runInNewContext(fs.readFileSync('node_modules/monaco-editor/esm/vs/nls/lang/zh-cn.js','utf8'),locale);
assert.equal(locale._VSCODE_NLS_LANGUAGE,'zh-cn');
assert.ok(locale._VSCODE_NLS_MESSAGES.some(s=>s.includes('剪切')));
assert.ok(locale._VSCODE_NLS_MESSAGES.some(s=>s.includes('粘贴')));
const boot = fs.readFileSync('src/main.tsx', 'utf8');
const render = fs.readFileSync('src/render.tsx', 'utf8');
const monaco = fs.readFileSync('src/monaco.ts', 'utf8');
assert.match(boot, /if\s*\(\w+\s*===\s*["']zh-CN["']\)\s*\{?\s*await import\(["']monaco-editor\/nls\/lang\/zh-cn["']\)/);
assert.match(boot, /monaco-editor\/nls\/lang\/zh-cn[\s\S]*await import\(["']\.\/render["']\)/);
assert.match(render, /import ["']\.\/monaco["']/);
assert.doesNotMatch(monaco, /monaco-editor\/nls\/lang\/zh-cn/);
console.log('通过：按语言加载 Monaco 资源及加载顺序、执行入口隔离、选区/运行状态条件、中英文菜单及注册清理。');
