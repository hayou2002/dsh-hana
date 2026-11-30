import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import vm from 'node:vm';

import { buildCardDocument, sanitizeVarsCss } from '../lib/showcard/document.js';
import { normalizeConfig, DEFAULT_CONFIG } from '../lib/config.js';
import { memoryPaths } from '../lib/memory/paths.js';
import {
  addPinnedMemoryItem, readPinnedMemoryItems, removePinnedMemoryItems, renderPinnedMarkdown,
} from '../lib/memory/pinned.js';
import {
  assembleMemory, parseMemoryMd, readCompiledMemory, writeCompiledMemory, normalizeSectionBody,
} from '../lib/memory/store.js';
import { addFacts, searchFacts, replaceFactsForSession, loadFacts } from '../lib/memory/facts.js';
import { buildMemoryPromptText } from '../lib/memory/prompt.js';
import { saveCard, readCard, listCards, isValidCardId } from '../lib/showcard/cards.js';
import { createShowCardTool } from '../lib/showcard/tool.js';
import { createCardGuideTool } from '../lib/showcard/guide.js';
import { createMemoryTools } from '../lib/memory/tools.js';
import { registerHost } from '../lib/host.js';
import * as host from '../lib/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const pkgRoot = join(here, '..');
const pkg = JSON.parse(readFileSync(join(pkgRoot, 'package.json'), 'utf8'));

function tempRoot() {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-hana-'));
  return { dir, paths: memoryPaths(dir), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

// ── 包与入口 ─────────────────────────────────────────────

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
  const yml = readFileSync(join(pkgRoot, 'cordis.patch.yml'), 'utf8');
  assert.match(yml, /- id: dsh-hana/);
  assert.match(yml, /name: dsh-hana/);
});

// ── 配置 ─────────────────────────────────────────────────

test('normalizeConfig 合并默认值并做类型收敛', () => {
  assert.deepEqual(normalizeConfig(undefined), { ...DEFAULT_CONFIG });
  const cfg = normalizeConfig({ memoryEnabled: false, turnsPerSummary: '5', provider: 7, unknown: 'x' });
  assert.equal(cfg.memoryEnabled, false);
  assert.equal(cfg.turnsPerSummary, 5);
  assert.equal(cfg.provider, '7');
  assert.equal(cfg.unknown, undefined);
});

// ── 置顶记忆 ─────────────────────────────────────────────

test('置顶记忆:新增/去重/读取/删除往返', () => {
  const t = tempRoot();
  try {
    const first = addPinnedMemoryItem(t.paths, '用户喜欢简短回答');
    assert.equal(first.alreadyExists, false);
    assert.match(first.item.id, /^pin_/);

    const dup = addPinnedMemoryItem(t.paths, '用户喜欢简短回答');
    assert.equal(dup.alreadyExists, true);

    assert.equal(readPinnedMemoryItems(t.paths).length, 1);

    const removed = removePinnedMemoryItems(t.paths, { keyword: '简短' });
    assert.equal(removed.removed.length, 1);
    assert.equal(readPinnedMemoryItems(t.paths).length, 0);
  } finally { t.cleanup(); }
});

test('置顶记忆:markdown 渲染多行条目', () => {
  const md = renderPinnedMarkdown([{ content: '第一行\n第二行' }]);
  assert.equal(md, '- 第一行\n  第二行\n');
});

// ── 汇编记忆 ─────────────────────────────────────────────

test('记忆装配:四段 → memory.md → 解析往返', () => {
  const t = tempRoot();
  try {
    writeCompiledMemory(t.paths, { facts: '用户是开发者', today: '在移植记忆系统', week: '', longterm: '长期关注 DSH' });
    const md = readFileSync(t.paths.memoryMd, 'utf8');
    assert.match(md, /## 重要事实/);
    assert.match(md, /## 今天/);
    assert.doesNotMatch(md, /## 本周早些时候/);

    const parsed = parseMemoryMd(md);
    assert.equal(parsed.facts, '用户是开发者');
    assert.equal(parsed.today, '在移植记忆系统');
    assert.equal(parsed.week, '');

    const round = readCompiledMemory(t.paths);
    assert.equal(round.longterm, '长期关注 DSH');
  } finally { t.cleanup(); }
});

test('记忆装配:空内容不写入,占位符折叠为空', () => {
  assert.equal(normalizeSectionBody('(暂无记忆)'), '');
  assert.equal(normalizeSectionBody('(none)'), '');
  const t = tempRoot();
  try {
    assert.equal(writeCompiledMemory(t.paths, { facts: '', today: '', week: '', longterm: '' }), false);
    assert.equal(existsSync(t.paths.memoryMd), false);
    assert.equal(assembleMemory({ facts: '', today: 'x' }), '## 今天\n\nx\n');
  } finally { t.cleanup(); }
});

// ── 事实库 ───────────────────────────────────────────────

test('事实库:追加去重、按关键词/标签/日期检索', () => {
  const t = tempRoot();
  try {
    addFacts(t.paths, [
      { fact: '用户偏好中文回复', tags: ['偏好'], time: '2026-11-01T00:00:00.000Z' },
      { fact: '项目使用 pnpm', tags: ['工程'], time: '2026-11-20T00:00:00.000Z' },
    ], 's1');
    addFacts(t.paths, [{ fact: '用户偏好中文回复' }], 's2');
    assert.equal(loadFacts(t.paths).facts.length, 2);

    assert.equal(searchFacts(t.paths, { query: '中文' }).length, 1);
    assert.equal(searchFacts(t.paths, { tags: ['工程'] }).length, 1);
    assert.equal(searchFacts(t.paths, { dateFrom: '2026-11-15' }).length, 1);
  } finally { t.cleanup(); }
});

test('事实库:按 session 整体替换', () => {
  const t = tempRoot();
  try {
    addFacts(t.paths, [{ fact: 'a' }, { fact: 'b' }], 's1');
    replaceFactsForSession(t.paths, [{ fact: 'c' }], 's1');
    const facts = loadFacts(t.paths).facts.map((f) => f.fact);
    assert.deepEqual(facts, ['c']);
  } finally { t.cleanup(); }
});

// ── 注入文本 ─────────────────────────────────────────────

test('记忆注入:无内容返回空串,有内容包含规则与两段', () => {
  assert.equal(buildMemoryPromptText({}), '');
  const text = buildMemoryPromptText({ pinned: '- 记住 A', memory: '## 重要事实\n\nB' });
  assert.match(text, /记忆使用规则/);
  assert.match(text, /# 置顶记忆/);
  assert.match(text, /# 长期记忆/);
});

test('记忆注入:超长记忆被截断并标注', () => {
  const text = buildMemoryPromptText({ memory: 'x'.repeat(20), maxChars: 10 });
  assert.match(text, /已截断/);
});

// ── 工具定义 ─────────────────────────────────────────────

test('记忆工具:四个工具形状正确并能执行', async () => {
  const t = tempRoot();
  try {
    const tools = createMemoryTools(t.paths);
    assert.deepEqual(tools.map((x) => x.name), ['pin_memory', 'unpin_memory', 'search_memory', 'memory_status']);
    for (const tool of tools) {
      assert.equal(typeof tool.description, 'string');
      assert.equal(tool.parameters.type, 'object');
      assert.equal(typeof tool.execute, 'function');
    }
    const pin = tools[0];
    const value = await pin.execute({ content: '记住 B' });
    assert.equal(value.alreadyExists, false);
    const status = await tools[3].execute({});
    assert.equal(status.pinned, 1);
  } finally { t.cleanup(); }
});

test('show_card 工具:保存卡片并在 render 中给出 hana-card 围栏', async () => {
  const t = tempRoot();
  try {
    const tool = createShowCardTool(t.paths);
    assert.equal(tool.name, 'show_card');
    const value = await tool.execute({ title: 'demo', code: '<h2>Hi</h2>' });
    assert.match(value.cardId, /^c_/);
    const rendered = tool.output.render({}, value);
    const joined = rendered.map((b) => b.text).join('');
    assert.match(joined, /```hana-card/);
    assert.match(joined, /<h2>Hi<\/h2>/);
    assert.ok(readCard(t.paths, value.cardId));
    assert.equal(listCards(t.paths).length, 1);
  } finally { t.cleanup(); }
});

test('show_card 工具:空 code 抛错', async () => {
  const t = tempRoot();
  try {
    const tool = createShowCardTool(t.paths);
    await assert.rejects(() => tool.execute({ title: 'x', code: '  ' }), /non-empty code/);
  } finally { t.cleanup(); }
});

test('card_guide 工具:返回手册正文', async () => {
  const tool = createCardGuideTool();
  const value = await tool.execute({});
  assert.match(value.handbook, /Interactive Card Design Handbook/);
  assert.match(value.handbook, /--accent/);
});

test('卡片 id 校验与路径穿越防护', () => {
  assert.equal(isValidCardId('c_abc_0_z9'), true);
  assert.equal(isValidCardId('../evil'), false);
  assert.equal(isValidCardId('a/b'), false);
});

// ── 宿主装配 ─────────────────────────────────────────────

test('registerHost:注册记忆与卡片工具,并挂系统提示段', () => {
  const t = tempRoot();
  const previous = process.env.DSH_HOME;
  process.env.DSH_HOME = t.dir;
  try {
    const registered = [];
    const sections = [];
    const scoped = {
      tools: { register(def) { registered.push(def.name); return () => {}; } },
      systemPrompt: { section(spec) { sections.push(spec); return () => {}; } },
      effect(fn) { return fn(); },
    };
    const ctx = { inject(_deps, cb) { cb(scoped); } };
    registerHost(ctx, { showcardEnabled: true, memoryEnabled: true });
    assert.ok(registered.includes('pin_memory'));
    assert.ok(registered.includes('show_card'));
    assert.ok(registered.includes('hana_card_guide'));
    assert.equal(sections.length, 1);
    assert.equal(sections[0].name, 'dsh-hana-memory');
    assert.equal(typeof sections[0].text, 'function');
    assert.equal(sections[0].text(), '');
  } finally {
    if (previous === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previous;
    t.cleanup();
  }
});

test('registerHost:关闭开关时不注册对应工具', () => {
  const registered = [];
  const sections = [];
  const scoped = {
    tools: { register(def) { registered.push(def.name); return () => {}; } },
    systemPrompt: { section(spec) { sections.push(spec); return () => {}; } },
    effect(fn) { return fn(); },
  };
  const ctx = { inject(_deps, cb) { cb(scoped); } };
  registerHost(ctx, { showcardEnabled: false, memoryEnabled: false });
  assert.deepEqual(registered, []);
  assert.deepEqual(sections, []);
});

// ── 卡片包壳 ─────────────────────────────────────────────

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

// ── 客户端 bundle ───────────────────────────────────────

function loadClient() {
  const source = readFileSync(join(pkgRoot, 'lib/client.js'), 'utf8');
  let loaded = null;
  const windowStub = { __ModuleLoader__: { load: (entry) => { loaded = entry; } } };
  const context = vm.createContext({ window: windowStub, console, setTimeout, clearTimeout });
  vm.runInContext(source, context, { filename: 'lib/client.js' });
  return { loaded, windowStub };
}

test('client bundle:loader id 等于包名,导出 apply/inject', () => {
  const { loaded } = loadClient();
  assert.ok(loaded, 'client.js 必须调用 __ModuleLoader__.load');
  assert.equal(loaded.id, pkg.name);
  const ReactStub = { createElement: () => null, useState: (v) => [v, () => {}], useEffect: () => {}, useMemo: (f) => f(), useRef: () => ({ current: null }) };
  const mod = loaded.factory(() => ReactStub);
  assert.equal(typeof mod.apply, 'function');
  assert.equal(JSON.stringify(mod.inject), JSON.stringify(['slots']));
  assert.equal(mod.default, undefined);
});

test('client apply:注册 hana-card 围栏层并清理调试全局', () => {
  const { loaded, windowStub } = loadClient();
  const ReactStub = { createElement: () => null, useState: (v) => [v, () => {}], useEffect: () => {}, useMemo: (f) => f(), useRef: () => ({ current: null }) };
  const mod = loaded.factory(() => ReactStub);

  const registrations = [];
  let disposed = null;
  const ctx = {
    slots: {
      inject(name, cb) { assert.equal(name, 'conversation.chat.markdown.fence'); cb(); },
      register(spec, component) { registrations.push({ spec, component }); return () => {}; },
    },
    effect(fn) { disposed = fn(); },
  };
  mod.apply(ctx);
  assert.equal(registrations.length, 1);
  assert.equal(registrations[0].spec.key, 'hana-card');
  assert.ok(windowStub.__DSH_HANA__);
  disposed();
  assert.equal(windowStub.__DSH_HANA__, undefined);
});

test('client buildDocument:产出 iframe 可用的完整文档并带高度上报', () => {
  const { loaded } = loadClient();
  const ReactStub = { createElement: () => null, useState: (v) => [v, () => {}], useEffect: () => {}, useMemo: (f) => f(), useRef: () => ({ current: null }) };
  const mod = loaded.factory(() => ReactStub);
  const doc = mod.__internals.buildDocument('<h1>x</h1>');
  assert.match(doc, /^<!DOCTYPE html>/);
  assert.match(doc, /hana\.card-resize/);
});
