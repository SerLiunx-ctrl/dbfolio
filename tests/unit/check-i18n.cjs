const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { load } = require('./load-ts.cjs');
const { tr, resolveLanguage, configureLanguage } = load('src/i18n.ts');
const messages = load('src/i18n/en.ts').default;
const keys = new Set();
const parameters = text => (text.match(/\{\d+\}/g) ?? []).sort();

assert.equal(resolveLanguage('system', 'zh-Hans'), 'zh-CN');
assert.equal(resolveLanguage('system', 'en-GB'), 'en');
assert.equal(resolveLanguage('zh-CN', 'en-US'), 'zh-CN');
assert.equal(resolveLanguage('en', 'zh-CN'), 'en');
assert.equal(tr('第 {0} 页', 3), '第 3 页');
configureLanguage('en', 'en', messages);
assert.equal(tr('第 {0} 页', 3), 'Page 3');
assert.equal(tr('缺少参数 {0}', '中文{0}$&'), 'Missing parameter 中文{0}$&');
assert.equal(tr('未收录 {0}', 'A'), '未收录 A');
assert.equal(tr('{0} 个对象', 0), '0 objects');
assert.equal(tr('{0} 个对象', 1), '1 object');
assert.equal(tr('{0} 个对象', 2), '2 objects');
assert.equal(tr('constructor'), 'constructor');
assert.ok(tr('输入 确认生产写入 后继续保存').includes(tr('确认生产写入')));

for (const file of fs.readdirSync('src/i18n/en').filter(name => name.endsWith('.json'))) {
  const catalog = JSON.parse(fs.readFileSync(path.join('src/i18n/en', file), 'utf8'));
  for (const [key, value] of Object.entries(catalog)) {
    assert.ok(!keys.has(key), '重复键 ' + key);
    keys.add(key);
    if (typeof value !== 'string') {
      assert.deepEqual(Object.keys(value).sort(), ['one','other']);
      assert.ok(parameters(key).includes('{0}'));
    }
    for (const text of typeof value === 'string' ? [value] : Object.values(value)) {
      assert.ok(text.trim() && !/\p{Script=Han}/u.test(text), '英文翻译缺失 ' + key);
      assert.deepEqual(parameters(text), parameters(key), '参数错误 ' + key);
    }
    assert.deepEqual(messages[key], value, '词典未加载 ' + key);
  }
}

// Windows 构建不会编译 macOS 专属菜单，额外校验这些词条的原生翻译。
const nativeCatalog = fs.readFileSync('src-tauri/src/i18n/en.rs', 'utf8');
const macMenu = fs.readFileSync('src-tauri/src/native_app_menu.rs', 'utf8');
const menuLabels = Array.from(macMenu.matchAll(/i18n::tr!\(("(?:[^"\\]|\\.)*")\)/g), match => match[1]);
assert.ok(menuLabels.length > 0);
for (const label of menuLabels) {
  assert.ok(nativeCatalog.includes('(' + label + ') =>'), 'macOS 原生菜单缺少英文翻译 ' + label);
}

// 直接扫描源文件，覆盖静态菜单、JSX、可访问名称及动态模板。任务分类是 IPC 内部值。
const missing = [], raw = [], used = new Set();
const taskCodes = new Set(['查询','修改','导入','导出','同步','生成','更新','元数据']);
for (const name of fs.readdirSync('src', { recursive:true })) {
  if (!/\.tsx?$/.test(name)) continue;
  const file = path.join('src', name);
  const source = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  function visit(node) {
    const parent = node.parent;
    const where = () => file + ':' + (source.getLineAndCharacterOfPosition(node.getStart()).line + 1);
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'tr') {
      const [key, ...args] = node.arguments;
      if (key && ts.isStringLiteralLike(key)) {
        used.add(key.text);
        if (!keys.has(key.text)) missing.push(where() + ' ' + key.text);
        const slots = [...new Set(parameters(key.text))].sort();
        assert.deepEqual(slots, args.map((_, index) => '{' + index + '}').sort(), where());
      }
    }
    if ((ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateLiteralToken(node)) && /\p{Script=Han}/u.test(node.text)) {
      const translated = ts.isCallExpression(parent) && parent.expression.getText() === 'tr' && parent.arguments[0] === node;
      const internalKind = taskCodes.has(node.text) && (['useTaskStore.ts','taskInvoke.ts','index.ts'].includes(path.basename(name))
        || ts.isJsxAttribute(parent) && ['taskKind','kind'].includes(parent.name.getText())
        || ts.isBinaryExpression(parent) && parent.left.getText() === 'taskKind');
      const literal = name === 'main.tsx' || (name.endsWith('LanguagePreference.tsx') && node.text === '简体中文');
      if (!translated && !internalKind && !literal) raw.push(where() + ' ' + node.text.slice(0, 40));
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}
assert.deepEqual(missing, [], '英文词典缺项');
assert.deepEqual(raw, [], '发现未标记的中文文案');
console.log('通过：' + used.size + ' 个静态词条、参数一致性、系统语言、切换、回退与原值保护。');
