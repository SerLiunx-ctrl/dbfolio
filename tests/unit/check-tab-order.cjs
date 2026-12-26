const assert = require('node:assert/strict');
const { createLoader } = require('./load-ts.cjs');
const settings = new Map();
const loadStore = createLoader({
  '../ipc': { api: { settingsSet: async (k,v) => settings.set(k,v), settingsGet: async k => settings.get(k) ?? null } },
  './useEditGuard': { useEditGuard: { getState: () => ({ entries: {} }) }, confirmEdits: async () => true },
});
function load(file,name) { return loadStore(file)[name]; }
(async()=>{const store=load('src/stores/useTabStore.ts','useTabStore');const tabs=['a','hidden','b','c'].map(id=>({id,kind:'query',sessionId:id==='hidden'?'other':'s',database:'db',title:id}));store.setState({tabs,activeId:'b'});store.getState().moveTab('c','a',false);assert.deepEqual(store.getState().tabs.map(t=>t.id),['c','a','hidden','b']);assert.equal(store.getState().activeId,'b');store.getState().moveTab('a','b',true);assert.deepEqual(store.getState().tabs.map(t=>t.id),['c','hidden','b','a']);store.getState().moveTab('a','missing',true);assert.equal(store.getState().tabs.length,4);store.getState().moveTab('a','a',true);assert.equal(store.getState().tabs.length,4);const prefs=load('src/stores/useSettingsStore.ts','useSettingsStore');assert.equal(prefs.getState().wrapTabs,false);await prefs.getState().setWrapTabs(true);assert.equal(settings.get('ui_wrap_tabs'),'1');prefs.setState({wrapTabs:false});await prefs.getState().load();assert.equal(prefs.getState().wrapTabs,true);console.log('通过：前后拖动、隐藏会话、活动页保持、无效目标、换行设置保存及恢复');})().catch(e=>{console.error(e);process.exit(1)});
