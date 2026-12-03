const { readFileSync } = require('node:fs');
const assert = require('node:assert/strict');
const ts = require('typescript');

const moduleCode = ts.transpileModule(readFileSync('src/app/shortcutModel.ts', 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
}).outputText;
const model = {};
new Function('require', 'exports', moduleCode)(path => {
  assert.equal(path, './platform');
  return { isMacDesktopApp: () => false };
}, model);

const chord = (key, modifiers = {}) => ({ key, ctrlKey: false, altKey: false, shiftKey: false, metaKey: false, ...modifiers });
const windows = model.defaultBindings('windows');
const mac = model.defaultBindings('macos');

assert.deepEqual(model.bindingsErrors(windows, 'windows'), []);
assert.equal(model.eventShortcut(chord('s', { ctrlKey: true }), 'windows'), 'Ctrl+S');
assert.equal(model.eventShortcut(chord('+', { ctrlKey: true, shiftKey: true }), 'windows'), 'Ctrl+=');
assert.equal(model.eventShortcut(chord('s', { metaKey: true }), 'windows'), null);
assert.equal(model.eventShortcut(chord(' ', { ctrlKey: true }), 'windows'), 'Ctrl+Space');
assert(model.bindingError('Alt+F4', 'save', 'windows'));
assert(model.bindingError('Alt+Tab', 'save', 'windows'));
assert(model.bindingError('Ctrl+C', 'save', 'windows'));
assert(model.bindingError('S', 'save', 'windows'));
assert.equal(model.bindingError('F6', 'execute', 'windows'), '');
assert(model.bindingsErrors({ ...windows, save: 'Ctrl+P' }, 'windows').length);
assert.deepEqual(model.parseBindings('{bad', 'windows'), windows);
assert.deepEqual(model.parseBindings(JSON.stringify({ ...windows, save: 'Ctrl+P' }), 'windows'), windows);
assert.equal(model.parseBindings(JSON.stringify({ ...windows, save: '' }), 'windows').save, '');
assert.equal(model.parseBindings(JSON.stringify({ ...windows, execute: 'F6' }), 'windows').execute, 'F6');

assert.deepEqual(model.bindingsErrors(mac, 'macos'), []);
assert(Object.values(mac).every(key => key.startsWith('Cmd+')));
assert.equal(mac.settings, model.MAC_SETTINGS_SHORTCUT);
assert.equal(model.displayShortcut(mac.save, 'macos'), '⌘S');
assert.equal(model.displayShortcut(mac.execute, 'macos'), '⌘↩');
assert.equal(model.displayShortcut(mac.undoLocal, 'macos'), '⌥⌘Z');
assert.equal(model.displayShortcut(mac.zoomIn, 'macos'), '⌘+');
assert.equal(model.displayShortcut('Ctrl+Alt+S', 'macos'), '⌃⌥S');
assert.equal(model.displayShortcut(windows.zoomIn, 'windows'), 'Ctrl++');
assert.equal(model.eventShortcut(chord('s', { metaKey: true }), 'macos'), 'Cmd+S');
assert.equal(model.eventShortcut(chord('s', { metaKey: true, isComposing: true }), 'macos'), null);
assert.equal(model.eventShortcut(chord('Ω', { metaKey: true, altKey: true, code: 'KeyZ' }), 'macos'), 'Cmd+Alt+Z');
assert.equal(model.eventShortcut(chord('Dead', { metaKey: true, altKey: true, code: 'KeyE' }), 'macos'), 'Cmd+Alt+E');
assert.equal(model.eventShortcut(chord('Dead', { altKey: true, code: 'KeyE' }), 'macos'), null);
assert.equal(model.eventShortcut(chord('+', { metaKey: true, shiftKey: true }), 'macos'), 'Cmd+=');
for (const key of ['Cmd+Q', 'Cmd+W', 'Cmd+Tab', 'Cmd+Space', 'Cmd+Ctrl+F', 'Cmd+,']) {
  assert.match(model.bindingError(key, 'save', 'macos'), /macOS/);
}
for (const key of ['Cmd+A', 'Cmd+C', 'Cmd+V', 'Cmd+X', 'Cmd+Z', 'Cmd+Backspace', 'Cmd+F']) {
  assert.match(model.bindingError(key, 'save', 'macos'), /编辑器/);
}
assert.equal(model.bindingError('Cmd+F', 'findData', 'macos'), '');
assert.equal(model.bindingError('Cmd+,', 'settings', 'macos'), '');
assert(model.bindingError('Alt+A', 'save', 'macos'));
assert(model.bindingsErrors({ ...mac, save: 'Cmd+P' }, 'macos').length);

assert.deepEqual(model.migrateLegacyMacBindings(null), mac);
assert.deepEqual(model.migrateLegacyMacBindings(JSON.stringify(windows)), mac);
assert.deepEqual(model.migrateLegacyMacBindings(JSON.stringify({ ...windows, save: 'Ctrl+Alt+S', execute: 'F6', quickOpen: '' })), {
  ...mac, save: 'Ctrl+Alt+S', execute: 'F6', quickOpen: '',
});
assert.equal(model.parseBindings(JSON.stringify({ ...mac, save: 'Ctrl+S' }), 'macos').save, 'Ctrl+S');
assert.deepEqual(model.parseBindings(JSON.stringify({ ...mac, save: 'Cmd+P' }), 'macos'), mac);
console.log('PASS Windows and macOS shortcuts, Option and IME handling, reserved combinations, conflicts and legacy preferences');
