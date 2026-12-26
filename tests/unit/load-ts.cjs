const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// 每个测试夹具独立缓存。按源文件目录递归加载相对依赖（包括实际翻译模块），只替换显式提供的依赖。
function createLoader(mocks = {}) {
  const cache = new Map();
  function load(file) {
    file = path.resolve(file);
    if (cache.has(file)) return cache.get(file).exports;
    const mod = { exports: {} };
    cache.set(file, mod);
    const result = ts.transpileModule(readFileSync(file, 'utf8'), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, esModuleInterop: true, target: ts.ScriptTarget.ES2022 },
      reportDiagnostics: true,
    });
    assert.deepEqual(result.diagnostics, [], `生产模块应能正确转译：${file}`);
    function resolve(name) {
      if (Object.hasOwn(mocks, name)) return mocks[name];
      if (!name.startsWith('.')) return require(name);
      const dependency = path.resolve(path.dirname(file), name);
      return name.endsWith('.json') ? require(dependency) : load(dependency + '.ts');
    }
    new Function('require', 'exports', 'module', result.outputText)(resolve, mod.exports, mod);
    return mod.exports;
  }
  return load;
}

module.exports = { createLoader, load: createLoader() };
