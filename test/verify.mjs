import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

import { buildCardDocument, sanitizeVarsCss } from '../lib/showcard/document.js';
import * as host from '../lib/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

test('package.json 声明了插件入口与 bundle patch', () => {
  assert.equal(pkg.name, 'dsh-hana');
  assert.equal(pkg.main, 'lib/index.js');
  assert.equal(pkg.exports['.'], './lib/index.js');
  assert.equal(pkg.exports['./client'], './lib/client.js');
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
  assert.equal(pkg.dsh.client.platform, 'web');
});

test('host 半平铺导出 name / inject / apply,且没有 default', () => {
  assert.equal(host.name, 'dsh-hana');
  assert.ok(Array.isArray(host.inject));
  assert.equal(typeof host.apply, 'function');
  assert.equal(host.default, undefined);
});

test('cordis.patch.yml 插入的 id 与包名一致', () => {
  const yml = readFileSync(join(root, 'cordis.patch.yml'), 'utf8');
  assert.match(yml, /- id: dsh-hana/);
  assert.match(yml, /name: dsh-hana/);
});

test('card-document 包壳:包裹宿主标签、注入 code、带高度上报', () => {
  const html = buildCardDocument({ code: '<h2>Hello</h2>', varsCss: '--accent: #123456;', title: 'Demo' });
  assert.match(html, /^<!DOCTYPE html>/);
  assert.match(html, /<title>Demo<\/title>/);
  assert.match(html, /--accent: #123456;/);
  assert.match(html, /<h2>Hello<\/h2>/);
  assert.match(html, /hana\.card-resize/);
  assert.match(html, /hana\.card-ping/);
  assert.match(html, /ResizeObserver/);
});

test('card-document 包壳:变量串里的尖括号被剥掉,不能逃逸 style', () => {
  const html = buildCardDocument({ code: 'x', varsCss: '</style><script>evil</script>' });
  assert.equal(sanitizeVarsCss('</style>'), '/style');
  assert.ok(!html.includes('</style><script>evil'));
});

test('card-document 包壳:空输入不抛错', () => {
  const html = buildCardDocument({});
  assert.match(html, /<body>/);
});

test('client bundle:module loader id 等于包名,导出 apply/inject', () => {
  const source = readFileSync(join(root, 'lib/client.js'), 'utf8');
  let loaded = null;
  const windowStub = {
    __ModuleLoader__: { load: (entry) => { loaded = entry; } }
  };
  const context = vm.createContext({ window: windowStub, console, setTimeout, clearTimeout });
  vm.runInContext(source, context, { filename: 'lib/client.js' });
  assert.ok(loaded, 'client.js 必须调用 __ModuleLoader__.load');
  assert.equal(loaded.id, pkg.name, 'loader id 必须等于 package.json name');

  const ReactStub = { createElement: () => null, useState: (v) => [v, () => {}], useEffect: () => {} };
  const moduleExports = loaded.factory(() => ReactStub);
  assert.equal(typeof moduleExports.apply, 'function');
  assert.equal(JSON.stringify(moduleExports.inject), JSON.stringify(['slots']));
  assert.equal(moduleExports.default, undefined);
});

test('client apply 设置并清理调试全局', () => {
  const source = readFileSync(join(root, 'lib/client.js'), 'utf8');
  let loaded = null;
  const windowStub = { __ModuleLoader__: { load: (entry) => { loaded = entry; } } };
  const context = vm.createContext({ window: windowStub, console, setTimeout, clearTimeout });
  vm.runInContext(source, context, { filename: 'lib/client.js' });
  const ReactStub = { createElement: () => null, useState: (v) => [v, () => {}], useEffect: () => {} };
  const mod = loaded.factory(() => ReactStub);

  let dispose = null;
  const ctx = {
    slots: {},
    effect: (fn) => { dispose = fn(); },
  };
  mod.apply(ctx);
  assert.ok(windowStub.__DSH_HANA__, 'apply 后应有调试全局');
  assert.equal(windowStub.__DSH_HANA__.version, pkg.version);
  dispose();
  assert.equal(windowStub.__DSH_HANA__, undefined, 'dispose 后应清理调试全局');
});
