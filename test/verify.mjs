import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, existsSync, mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import vm from 'node:vm';

import { buildCardDocument, sanitizeVarsCss } from '../lib/showcard/document.js';
import { normalizeConfig, DEFAULT_CONFIG } from '../lib/config.js';
import { memoryPaths } from '../lib/memory/paths.js';
import {
  addPinnedMemoryItem, readPinnedMemoryItems, removePinnedMemoryItems, replacePinnedMemoryItems, renderPinnedMarkdown,
} from '../lib/memory/pinned.js';
import {
  assembleMemory, parseMemoryMd, readCompiledMemory, writeCompiledMemory, normalizeSectionBody,
} from '../lib/memory/store.js';
import { addFacts, searchFacts, replaceFactsForSession, loadFacts } from '../lib/memory/facts.js';
import { buildMemoryPromptText, buildExperiencePromptText } from '../lib/memory/prompt.js';
import { saveCard, readCard, listCards, isValidCardId } from '../lib/showcard/cards.js';
import { createShowCardTool } from '../lib/showcard/tool.js';
import { createCardGuideTool } from '../lib/showcard/guide.js';
import { createMemoryTools } from '../lib/memory/tools.js';
import { registerHost } from '../lib/host.js';
import * as host from '../lib/index.js';
import { normalizeCleanupConfig, DEFAULT_CLEANUP_CONFIG } from '../lib/cleanup/config.js';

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
    registerHost(ctx, { memoryEnabled: true });
    assert.ok(registered.includes('pin_memory'));
    assert.ok(registered.includes('recall_experience'));
    assert.ok(registered.includes('record_experience'));
    assert.ok(!registered.includes('show_card'));
    assert.ok(!registered.includes('hana_card_guide'));
    const names = sections.map((s) => s.name).sort();
    assert.deepEqual(names, ['dsh-hana-experience', 'dsh-hana-memory']);
    const memSection = sections.find((s) => s.name === 'dsh-hana-memory');
    assert.equal(memSection.text(), '');
    const expSection = sections.find((s) => s.name === 'dsh-hana-experience');
    assert.equal(typeof expSection.text, 'function');
    assert.match(expSection.text(), /经验库使用规则/);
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
  registerHost(ctx, { showcardEnabled: false, memoryEnabled: false, experienceEnabled: false });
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

test('client apply:注册记忆与清理设置分区(不注册围栏),并清理调试全局', () => {
  const { loaded, windowStub } = loadClient();
  const ReactStub = { createElement: () => null, useState: (v) => [v, () => {}], useEffect: () => {}, useMemo: (f) => f(), useRef: () => ({ current: null }) };
  const mod = loaded.factory(() => ReactStub);

  const registrations = [];
  const injected = [];
  let disposed = null;
  const ctx = {
    slots: {
      inject(name, cb) { injected.push(name); cb(); },
      register(spec, component) { registrations.push({ spec, component }); return () => {}; },
    },
    effect(fn) { disposed = fn(); },
  };
  mod.apply(ctx);
  assert.ok(injected.length >= 1 && injected.every((n) => n === 'settings.section'));
  const ids = registrations.map((r) => r.spec.id).sort();
  assert.ok(ids.includes('dsh-hana'));
  assert.ok(!registrations.some((r) => r.spec.name === 'conversation.chat.markdown.fence'));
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

// ── 自动编译:纯逻辑与 LLM 适配 ───────────────────────────

import { callText } from '../lib/memory/llm.js';
import {
  logicalDateOf, buildTodayPrompt, buildDailyPrompt, buildLongtermPrompt, buildFactsPrompt,
  assembleWeekFromDaily, rollDailyWindow, listDailyDates,
} from '../lib/memory/compile.js';
import {
  readSummary, writeSummary, listSummaries, extractConversationMessages, buildRollingSummaryPrompt,
} from '../lib/memory/summary.js';

function stubLlm(reply) {
  return {
    async prepareCall(cfg) {
      return {
        stream(req) {
          return (async function* () {
            yield { type: 'text-delta', index: 0, text: reply };
            yield { type: 'finish', reason: { kind: 'stop' } };
          })();
        },
      };
    },
  };
}

test('callText:未配置 provider/model 直接抛错(不发请求)', async () => {
  await assert.rejects(() => callText(stubLlm('x'), { model: 'm', prompt: 'hi' }), /provider\/model not configured/);
  await assert.rejects(() => callText(stubLlm('x'), { provider: 'p', prompt: 'hi' }), /provider\/model not configured/);
});

test('callText:累积 text-delta 并返回文本', async () => {
  const text = await callText(stubLlm('你好世界'), { provider: 'p', model: 'm', prompt: 'hi' });
  assert.equal(text, '你好世界');
});

test('callText:finish 非 stop 时抛错', async () => {
  const llm = {
    async prepareCall() {
      return { stream() { return (async function* () { yield { type: 'finish', reason: { kind: 'error' } }; })(); } };
    },
  };
  await assert.rejects(() => callText(llm, { provider: 'p', model: 'm', prompt: 'x' }), /finished with error/);
});

test('逻辑日:凌晨 4 点前算前一天', () => {
  // 用 UTC 时间模拟:2026-11-30T02:00Z,偏移 0 → 逻辑日 2026-11-29
  const d = new Date('2026-11-30T02:00:00.000Z');
  assert.equal(logicalDateOf(d, 0), '2026-11-29');
  const d2 = new Date('2026-11-30T05:00:00.000Z');
  assert.equal(logicalDateOf(d2, 0), '2026-11-30');
});

test('编译 prompt 均包含输入内容', () => {
  assert.match(buildTodayPrompt([{ summary: '摘要A' }]), /摘要A/);
  assert.match(buildDailyPrompt('草稿B'), /草稿B/);
  assert.match(buildLongtermPrompt('旧长期', '新折叠'), /新折叠/);
  assert.match(buildFactsPrompt('旧事实', [{ summary: '摘要C' }]), /摘要C/);
});

test('assembleWeekFromDaily:取最近已结束逻辑日、排除今天、倒序补齐', () => {
  const t = tempRoot();
  try {
    for (const d of ['2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30']) {
      mkdirSync(t.paths.dailyDir, { recursive: true });
      writeFileSync(join(t.paths.dailyDir, d + '.md'), '内容 ' + d + '\n');
    }
    assert.deepEqual(listDailyDates(t.paths), ['2026-11-24','2026-11-25','2026-11-26','2026-11-27','2026-11-28','2026-11-29','2026-11-30']);
    const week = assembleWeekFromDaily(t.paths, { retain: 3, today: '2026-11-30', maxChars: 4000 });
    assert.match(week, /2026-11-27/);
    assert.match(week, /2026-11-28/);
    assert.match(week, /2026-11-29/);
    assert.doesNotMatch(week, /2026-11-30/);
    assert.doesNotMatch(week, /2026-11-26/);
  } finally { t.cleanup(); }
});

test('rollDailyWindow:滚出窗口的 daily 折叠并归档', async () => {
  const t = tempRoot();
  try {
    mkdirSync(t.paths.dailyDir, { recursive: true });
    for (const d of ['2026-11-20','2026-11-21','2026-11-22','2026-11-23','2026-11-24','2026-11-25','2026-11-26','2026-11-27']) {
      writeFileSync(join(t.paths.dailyDir, d + '.md'), '日记 ' + d + '\n');
    }
    const result = await rollDailyWindow(t.paths, {
      retain: 3, today: '2026-11-30', existingLongterm: '旧长期',
      llm: stubLlm('合并后的长期记忆'), config: { provider: 'p', model: 'm' },
    });
    assert.equal(result.folded, 5);
    assert.equal(result.longterm, '合并后的长期记忆');
    assert.equal(listDailyDates(t.paths).length, 3);
    assert.ok(existsSync(join(t.paths.dailyDir, 'archive', '2026-11-20.md')));
  } finally { t.cleanup(); }
});

test('extractConversationMessages:抽取 user/assistant 文本并带 seq', () => {
  const events = [
    { type: 'user/message', seq: 3, data: { message: { role: 'user', content: [{ type: 'text', text: '你好' }] } } },
    { type: 'assistant/message', seq: 5, data: { message: { role: 'assistant', content: [{ type: 'text', text: '在的' }, { type: 'tool-call', name: 'x' }] } } },
    { type: 'system/message', seq: 1, data: { message: { role: 'system', content: [{ type: 'text', text: 'sys' }] } } },
  ];
  const msgs = extractConversationMessages(events);
  assert.equal(msgs.length, 2);
  assert.deepEqual(msgs.map((m) => m.role), ['user', 'assistant']);
  assert.equal(msgs[1].text, '在的');
  assert.equal(msgs[1].seq, 5);
});

test('session 摘要读写往返与列表', () => {
  const t = tempRoot();
  try {
    writeSummary(t.paths, 'sess1', '摘要正文', 12);
    const rec = readSummary(t.paths, 'sess1');
    assert.equal(rec.summary, '摘要正文');
    assert.equal(rec.cursorSeq, 12);
    assert.equal(listSummaries(t.paths).length, 1);
  } finally { t.cleanup(); }
});

test('滚动摘要 prompt 包含已有摘要与新对话', () => {
  const p = buildRollingSummaryPrompt('旧摘要', [{ role: 'user', text: '新问题' }]);
  assert.match(p, /旧摘要/);
  assert.match(p, /新问题/);
});

// ── 调度器单次 tick 端到端(stub LLM) ─────────────────────

import { createMemoryTicker, startMemoryTicker } from '../lib/memory/ticker.js';
import { memoryPaths as mp } from '../lib/memory/paths.js';

test('ticker.tick:摘要 → 今日记忆 全链路(stub LLM)', async () => {
  const t = tempRoot();
  try {
    const llm = {
      async prepareCall() {
        return { stream() { return (async function* () { yield { type: 'text-delta', index: 0, text: '## 重要事实\n- x\n## 事情经过\n- y' }; yield { type: 'finish', reason: { kind: 'stop' } }; })(); } };
      },
    };
    const agents = { list: () => [{ session: { header: { id: 'sess-t1' }, eventsSnapshot: [
      { type: 'user/message', seq: 2, data: { message: { role: 'user', content: [{ type: 'text', text: '你好' }] } } },
      { type: 'assistant/message', seq: 4, data: { message: { role: 'assistant', content: [{ type: 'text', text: '在' }] } } },
    ] } }] };
    const c = { get: (n) => (n === 'agents' ? agents : n === 'llm' ? llm : null) };
    const engine = createMemoryTicker(c, { provider: 'p', model: 'm', turnsPerSummary: 1, dailyWindowDays: 6, memoryEnabled: true, autoCompile: true }, t.paths);
    const res = await engine.tick();
    assert.equal(res.summarized, 1);
    assert.equal(res.todayCompiled, true);
    assert.equal(readSummary(t.paths, 'sess-t1').cursorSeq, 4);
    const md = readFileSync(t.paths.memoryMd, 'utf8');
    assert.match(md, /## 今天/);
  } finally { t.cleanup(); }
});

test('ticker.tick:未达阈值不摘要', async () => {
  const t = tempRoot();
  try {
    const llm = { async prepareCall() { throw new Error('should not call'); } };
    const agents = { list: () => [{ session: { header: { id: 'sess-t2' }, eventsSnapshot: [
      { type: 'user/message', seq: 2, data: { message: { role: 'user', content: [{ type: 'text', text: 'hi' }] } } },
    ] } }] };
    const c = { get: (n) => (n === 'agents' ? agents : n === 'llm' ? llm : null) };
    const engine = createMemoryTicker(c, { provider: 'p', model: 'm', turnsPerSummary: 10, dailyWindowDays: 6, memoryEnabled: true, autoCompile: true }, t.paths);
    const res = await engine.tick();
    assert.equal(res.summarized, 0);
    assert.equal(readSummary(t.paths, 'sess-t2'), null);
  } finally { t.cleanup(); }
});

// ── 设置面板:配置存储 / 经验库 / 路由 ─────────────────────

import { loadUserConfig, saveUserConfig, loadRuntimeConfig } from '../lib/memory/config-store.js';
import { parseExperience, serializeExperience, readCategories, writeCategories, recordExperienceEntry, readExperienceIndex, findExperienceCategory } from '../lib/memory/experience.js';
import { createExperienceTools } from '../lib/memory/experience-tools.js';
import { buildState, registerSettingsRoutes } from '../lib/routes.js';

test('config-store:保存/读取与默认值合并', () => {
  const t = tempRoot();
  try {
    const merged = saveUserConfig(t.paths.root, { autoCompile: true, provider: 'magpie', model: 'm1' });
    assert.equal(merged.autoCompile, true);
    assert.equal(merged.provider, 'magpie');
    assert.equal(merged.turnsPerSummary, 10); // 默认保留
    const raw = loadUserConfig(t.paths.root);
    assert.equal(raw.provider, 'magpie');
    const rt = loadRuntimeConfig(t.paths.root);
    assert.equal(rt.model, 'm1');
  } finally { t.cleanup(); }
});

test('config-store:优先级 defaults < config.json < loader-row', () => {
  // 这里验证 host 的合并写法:normalizeConfig({...user, ...row})
  const merged = normalizeConfig({ ...{ provider: 'user-p', model: 'user-m' }, ...{ provider: 'row-p' } });
  assert.equal(merged.provider, 'row-p');
  assert.equal(merged.model, 'user-m');
});

test('experience:解析/序列化往返', () => {
  const raw = '# 前端\n1. 用 flex\n2. 别用 float\n\n# 调试\n1. 先复现\n';
  const cats = parseExperience(raw);
  assert.equal(cats.length, 2);
  assert.deepEqual(cats[0].entries, ['用 flex', '别用 float']);
  const out = serializeExperience(cats);
  assert.match(out, /# 前端/);
  assert.match(out, /1\. 用 flex/);
});

test('experience:分类文件 + 索引读写', () => {
  const t = tempRoot();
  try {
    writeCategories(t.paths, [{ name: '后端', entries: ['加索引'] }]);
    const cats = readCategories(t.paths);
    assert.equal(cats[0].name, '后端');
    assert.equal(cats[0].entries[0], '加索引');
    // 索引文件应被生成且包含分类名与路径
    const idx = readFileSync(t.paths.experienceIndex, 'utf8');
    assert.match(idx, /# 后端/);
    assert.match(idx, /experience\//);
    // 删除分类后索引同步
    writeCategories(t.paths, []);
    assert.equal(readCategories(t.paths).length, 0);
  } finally { t.cleanup(); }
});

test('buildState:聚合配置/置顶/汇编/事实/经验', () => {
  const t = tempRoot();
  try {
    saveUserConfig(t.paths.root, { autoCompile: true, provider: 'p', model: 'm' });
    replacePinnedMemoryItems(t.paths, ['记住 A']);
    writeCompiledMemory(t.paths, { facts: 'F', today: 'T', week: '', longterm: 'L' });
    writeCategories(t.paths, [{ name: '分类', entries: ['条目'] }]);
    const cfg = loadRuntimeConfig(t.paths.root);
    const state = buildState(t.paths, cfg);
    assert.equal(state.config.autoCompile, true);
    assert.equal(state.pins.length, 1);
    assert.equal(state.memory.facts, 'F');
    assert.equal(state.experience[0].name, '分类');
    assert.ok(state.facts && typeof state.facts.count === 'number');
  } finally { t.cleanup(); }
});

function fakeCctx() {
  let spec = null;
  const cctx = {
    webServer: { register(s) { spec = s; return () => {}; } },
    get(name) {
      if (name === 'connection') return { admit: () => ({ peer: { principal: { kind: 'owner' } } }) };
      if (name === 'llm') return { listProviders: () => [{ id: 'magpie', displayName: 'Magpie' }], listModels: async () => [{ id: 'group/deepseek-v4.1-flash', name: 'flash' }] };
      return null;
    },
    effect(fn) { return fn(); },
  };
  return { cctx, getSpec: () => spec };
}
async function callRoute(spec, method, sub, body) {
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
  const req = { method, url: '/api/dsh-hana' + sub, [Symbol.asyncIterator]: async function* () { if (payload) yield payload; } };
  const res = { _code: 0, _body: '', writeHead(c) { this._code = c; }, end(s) { this._body = s; } };
  await spec.handler(req, res);
  return { code: res._code, body: res._body ? JSON.parse(res._body) : null };
}

test('webServer 路由:prefix 注册 + GET state + PUT config + GET models', async () => {
  const t = tempRoot();
  try {
    const { cctx, getSpec } = fakeCctx();
    const runtimeConfig = normalizeConfig({});
    registerSettingsRoutes({ inject(_d, cb) { cb(cctx); } }, t.paths, runtimeConfig);
    const spec = getSpec();
    assert.equal(spec.kind, 'prefix');
    assert.equal(spec.path, '/api/dsh-hana');
    const state = await callRoute(spec, 'GET', '/state');
    assert.equal(state.code, 200);
    assert.ok(state.body.config);
    const cfg = await callRoute(spec, 'PUT', '/config', { autoCompile: true, provider: 'p', model: 'm' });
    assert.equal(cfg.code, 200);
    assert.equal(runtimeConfig.autoCompile, true);
    const models = await callRoute(spec, 'GET', '/models');
    assert.equal(models.code, 200);
    assert.equal(models.body.providers[0].id, 'magpie');
    assert.equal(models.body.providers[0].models[0].id, 'group/deepseek-v4.1-flash');
  } finally { t.cleanup(); }
});

test('webServer 路由:PUT pins 替换置顶', async () => {
  const t = tempRoot();
  try {
    const { cctx, getSpec } = fakeCctx();
    registerSettingsRoutes({ inject(_d, cb) { cb(cctx); } }, t.paths, normalizeConfig({}));
    const r = await callRoute(getSpec(), 'PUT', '/pins', { items: ['X', 'Y'] });
    assert.equal(r.code, 200);
    assert.equal(r.body.pins.length, 2);
  } finally { t.cleanup(); }
});

// ── S3 增量同步引擎 ───────────────────────────────────────

import { createHash } from 'node:crypto';
import { createSyncEngine, localManifest } from '../lib/sync/engine.js';
import { signRequest, createS3Store } from '../lib/sync/s3.js';

function memStore() {
  const m = new Map();
  return {
    _m: m,
    async get(k) { return m.has(k) ? Buffer.from(m.get(k)) : null; },
    async put(k, b) { m.set(k, Buffer.from(b)); },
    async head(k) { return m.has(k); },
  };
}

test('signRequest:生成合法授权头与 URL', () => {
  const cfg = { endpoint: 'https://s3.example.com', bucket: 'bk', region: 'us-east-1', accessKey: 'AK', secretKey: 'SK', pathStyle: true };
  const s = signRequest(cfg, 'PUT', 'hana/objects/abc', Buffer.from('hi'), new Date('2026-11-30T00:00:00Z'));
  assert.match(s.authorization, /^AWS4-HMAC-SHA256 Credential=AK\/20261130\/us-east-1\/s3\/aws4_request/);
  assert.match(s.url, /https:\/\/s3\.example\.com\/bk\/hana\/objects\/abc/);
  assert.equal(s.amzDate, '20261130T000000Z');
});

test('sync engine:push → 另一设备 pull → 增量覆盖 → 冲突保留 → 删除同步', async () => {
  const A = tempRoot();
  const B = tempRoot();
  const store = memStore();
  try {
    mkdirSync(join(A.paths.memoryDir), { recursive: true });
    writeFileSync(join(A.paths.memoryDir, 'memory.md'), 'A1');
    mkdirSync(A.paths.cardsDir, { recursive: true });
    writeFileSync(join(A.paths.cardsDir, 'c1.json'), '{}');

    const ea = createSyncEngine(A.paths, store, 'hana');
    const eb = createSyncEngine(B.paths, store, 'hana');

    const push1 = await ea.push();
    assert.equal(push1.uploaded, 2);

    const pull1 = await eb.pull();
    assert.equal(pull1.written, 2);
    assert.equal(readFileSync(join(B.paths.memoryDir, 'memory.md'), 'utf8'), 'A1');

    // A 修改并推送,B 本地未改 → 被覆盖
    writeFileSync(join(A.paths.memoryDir, 'memory.md'), 'A2');
    await ea.push();
    await eb.pull();
    assert.equal(readFileSync(join(B.paths.memoryDir, 'memory.md'), 'utf8'), 'A2');

    // 冲突:B 本地改但未推,A 也改并推 → B 保留本地并另存远端副本
    writeFileSync(join(B.paths.memoryDir, 'memory.md'), 'B-edit');
    writeFileSync(join(A.paths.memoryDir, 'memory.md'), 'A3');
    await ea.push();
    const conflict = await eb.pull();
    assert.ok(conflict.conflicts.includes('memory/memory.md'));
    assert.equal(readFileSync(join(B.paths.memoryDir, 'memory.md'), 'utf8'), 'B-edit');

    // 删除:A 删掉 c1 并推,B 同步删除
    unlinkSync(join(A.paths.cardsDir, 'c1.json'));
    await ea.push();
    const del = await eb.pull();
    assert.ok(del.deleted >= 1);
    assert.equal(existsSync(join(B.paths.cardsDir, 'c1.json')), false);
  } finally { A.cleanup(); B.cleanup(); }
});

test('localManifest:只跟踪 memory/experience/cards', () => {
  const t = tempRoot();
  try {
    mkdirSync(t.paths.memoryDir, { recursive: true });
    writeFileSync(join(t.paths.memoryDir, 'memory.md'), 'x');
    writeFileSync(join(t.paths.root, 'config.json'), '{}');
    writeCategories(t.paths, [{ name: 'c', entries: ['e'] }]);
    const m = localManifest(t.paths);
    assert.ok(m['memory/memory.md']);
    assert.ok(m['experience.md']);
    assert.ok(!m['config.json']);
  } finally { t.cleanup(); }
});

// ── 调度器:事件驱动 / snapshotEvents / 每日基线(新增) ─────────────

import { readSessionEvents, sessionIdOf, shiftLogicalDate } from '../lib/memory/ticker.js';

test('ticker:优先使用公开的 session.snapshotEvents()', async () => {
  const t = tempRoot();
  try {
    const events = [
      { type: 'user/message', seq: 1, data: { message: { role: 'user', content: [{ type: 'text', text: 'hi' }] } } },
      { type: 'assistant/message', seq: 2, data: { message: { role: 'assistant', content: [{ type: 'text', text: 'yo' }] } } },
    ];
    const session = { id: 'sess-snap', snapshotEvents: () => events };
    assert.equal(readSessionEvents(session).length, 2);
    assert.equal(sessionIdOf(session), 'sess-snap');
    // 无 snapshotEvents 时退回 eventsSnapshot
    assert.equal(readSessionEvents({ eventsSnapshot: events }).length, 2);
    assert.equal(readSessionEvents({}).length, 0);
  } finally { t.cleanup(); }
});

function stubTickerLlm(counter) {
  return {
    async prepareCall() {
      if (counter) counter.n += 1;
      return { stream() { return (async function* () {
        yield { type: 'text-delta', index: 0, text: '## 重要事实\n- x\n## 事情经过\n- y' };
        yield { type: 'finish', reason: { kind: 'stop' } };
      })(); } };
    },
  };
}

test('ticker.notifyTurn:未摘要消息数达到阈值才摘要,并刷新今日', async () => {
  const t = tempRoot();
  try {
    const low = { id: 'sess-low', snapshotEvents: () => [
      { type: 'user/message', seq: 1, data: { role: 'user', content: [{ type: 'text', text: '只有一条' }] } },
    ] };
    const session = { id: 'sess-turn', snapshotEvents: () => [
      { type: 'user/message', seq: 1, data: { role: 'user', content: [{ type: 'text', text: '你好' }] } },
      { type: 'assistant/message', seq: 2, data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '在' }] } } },
    ] };
    const c = { get: (n) => (n === 'agents' ? { list: () => [{ session }] } : n === 'llm' ? stubTickerLlm() : null) };
    const engine = createMemoryTicker(c, { provider: 'p', model: 'm', turnsPerSummary: 2, dailyWindowDays: 6, memoryEnabled: true, autoCompile: true }, t.paths);
    assert.equal(engine.notifyTurn(low), null); // 1 条 < 阈值 2,不触发
    const p = engine.notifyTurn(session);
    assert.ok(p && typeof p.then === 'function');
    await p;
    assert.equal(readSummary(t.paths, 'sess-turn').cursorSeq, 2);
    assert.match(readFileSync(t.paths.memoryMd, 'utf8'), /## 今天/);
  } finally { t.cleanup(); }
});

test('ticker:每日任务基线只建立一次,同日不重复', async () => {
  const t = tempRoot();
  try {
    const c = { get: (n) => (n === 'agents' ? { list: () => [] } : n === 'llm' ? stubTickerLlm() : null) };
    const engine = createMemoryTicker(c, { provider: 'p', model: 'm', turnsPerSummary: 5, dailyWindowDays: 6, memoryEnabled: true, autoCompile: true }, t.paths);
    await engine.tick();
    assert.ok(existsSync(join(t.paths.stateDir, 'daily-state.json')));
    const again = await engine.runDailyJob();
    assert.equal(again.skipped, true);
    assert.equal(again.reason, 'already_done');
  } finally { t.cleanup(); }
});

test('ticker:没有新摘要时不调用模型(不再每 tick 全量重编)', async () => {
  const t = tempRoot();
  try {
    const counter = { n: 0 };
    const session = { id: 'sess-clean', snapshotEvents: () => [
      { type: 'user/message', seq: 1, data: { message: { role: 'user', content: [{ type: 'text', text: 'hi' }] } } },
    ] };
    const c = { get: (n) => (n === 'agents' ? { list: () => [{ session }] } : n === 'llm' ? stubTickerLlm(counter) : null) };
    const engine = createMemoryTicker(c, { provider: 'p', model: 'm', turnsPerSummary: 10, dailyWindowDays: 6, memoryEnabled: true, autoCompile: true }, t.paths);
    const res = await engine.tick();
    assert.equal(res.summarized, 0);
    assert.equal(res.todayCompiled, false);
    assert.equal(counter.n, 0); // 未达阈值 + 无摘要 → 完全不调用 LLM
  } finally { t.cleanup(); }
});

test('shiftLogicalDate:逻辑日前后位移', () => {
  assert.equal(shiftLogicalDate('2026-11-30', -1), '2026-11-29');
  assert.equal(shiftLogicalDate('2026-12-01', -1), '2026-11-30');
});

test('ticker.runDailyJob:先蒸馏昨日草稿再清空 today(跨日顺序修复)', async () => {
  const t = tempRoot();
  try {
    mkdirSync(t.paths.memoryDir, { recursive: true });
    writeFileSync(t.paths.todayMd, '昨天的最终草稿');
    const today = logicalDateOf();
    const yesterday = shiftLogicalDate(today, -1);
    mkdirSync(t.paths.stateDir, { recursive: true });
    writeFileSync(join(t.paths.stateDir, 'daily-state.json'), JSON.stringify({
      schemaVersion: 1, logicalDate: yesterday, lastDailyJobDate: yesterday, completedSteps: {},
    }));
    const c = { get: (n) => (n === 'agents' ? { list: () => [] } : n === 'llm' ? stubTickerLlm() : null) };
    const engine = createMemoryTicker(c, { provider: 'p', model: 'm', turnsPerSummary: 10, dailyWindowDays: 6, memoryEnabled: true, autoCompile: true }, t.paths);
    const res = await engine.runDailyJob();
    assert.equal(res.completed, true);
    assert.ok(existsSync(join(t.paths.dailyDir, yesterday + '.md')), '昨日日记应落盘');
    assert.equal(readFileSync(t.paths.todayMd, 'utf8').trim(), '', '今日段应被清空交给新一天');
    const state = JSON.parse(readFileSync(join(t.paths.stateDir, 'daily-state.json'), 'utf8'));
    assert.equal(state.lastDailyJobDate, today);
  } finally { t.cleanup(); }
});


// ── 经验库:真实事件形状 / 工具 / 注入 ─────────────────────

test('extractConversationMessages:兼容 DSH 真实事件形状(user 消息 data 即消息本体)', () => {
  const events = [
    { type: 'user/message', seq: 3, time: 1700000000000, data: { role: 'user', content: [{ type: 'text', text: '你好' }] } },
    { type: 'assistant/message', seq: 5, time: 1700000001000, data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: '在的' }, { type: 'tool-call' }] } } },
    { type: 'system/message', seq: 1, data: { role: 'system', content: [{ type: 'text', text: 'sys' }] } },
  ];
  const msgs = extractConversationMessages(events);
  assert.equal(msgs.length, 2);
  assert.deepEqual(msgs.map((m) => m.role), ['user', 'assistant']);
  assert.equal(msgs[0].text, '你好');
  assert.equal(msgs[1].text, '在的');
  assert.equal(msgs[0].seq, 3);
  assert.equal(msgs[1].seq, 5);
});

test('experience:recordExperienceEntry 追加/去重/分类索引', () => {
  const t = tempRoot();
  try {
    const first = recordExperienceEntry(t.paths, '工具习惯', '删除文件前先确认绝对路径');
    assert.equal(first.added, true);
    const dup = recordExperienceEntry(t.paths, '工具习惯', '删除文件前先确认绝对路径');
    assert.equal(dup.added, false);
    recordExperienceEntry(t.paths, '回复风格', '先给结论再解释');

    const cats = readCategories(t.paths);
    assert.equal(cats.length, 2);
    assert.ok(findExperienceCategory(t.paths, '工具习惯'));
    const index = readExperienceIndex(t.paths);
    assert.match(index, /工具习惯/);
    assert.match(index, /experience\//);

    // 危险分类名被拒绝
    assert.throws(() => recordExperienceEntry(t.paths, '../evil', 'x'), /invalid experience category/);
  } finally { t.cleanup(); }
});

test('experience 工具:recall 无参返回索引、带参返回分类、record 可写入', async () => {
  const t = tempRoot();
  try {
    const tools = createExperienceTools(t.paths);
    assert.deepEqual(tools.map((x) => x.name), ['recall_experience', 'record_experience']);

    // 空库
    const empty = await tools[0].execute({});
    assert.match(empty.text, /暂无内容/);

    const rec = await tools[1].execute({ category: '调试', content: '先复现再修根因' });
    assert.match(rec.text, /已记录经验/);
    const dup = await tools[1].execute({ category: '调试', content: '先复现再修根因' });
    assert.match(dup.text, /已存在/);

    const idx = await tools[0].execute({});
    assert.match(idx.text, /调试/);
    const one = await tools[0].execute({ category: '调试' });
    assert.match(one.text, /先复现再修根因/);
    const missing = await tools[0].execute({ category: '不存在' });
    assert.match(missing.text, /未找到/);

    // render 输出为纯文本
    const rendered = tools[1].output.render({}, rec);
    assert.equal(rendered[0].type, 'text');
    assert.match(rendered[0].text, /已记录经验/);
  } finally { t.cleanup(); }
});

test('experience 注入文本:包含使用规则与分类索引', () => {
  const text = buildExperiencePromptText({ categories: [{ name: '前端', entries: ['用 flex'] }, { name: '空类', entries: [] }] });
  assert.match(text, /经验库使用规则/);
  assert.match(text, /recall_experience/);
  assert.match(text, /record_experience/);
  assert.match(text, /前端/);
  assert.doesNotMatch(text, /空类/);
  // 无分类也返回规则
  assert.match(buildExperiencePromptText({ categories: [] }), /经验库使用规则/);
});

test('buildState:带 tickerRef 时输出运行状态', () => {
  const t = tempRoot();
  try {
    const cfg = normalizeConfig({});
    const withEngine = buildState(t.paths, cfg, { engine: { getHealth: () => ({ lastSuccessAt: '2026-11-30T00:00:00Z' }) } });
    assert.equal(withEngine.ticker.ready, true);
    assert.equal(withEngine.ticker.health.lastSuccessAt, '2026-11-30T00:00:00Z');
    const noEngine = buildState(t.paths, cfg);
    assert.equal(noEngine.ticker.ready, false);
  } finally { t.cleanup(); }
});

test('ticker:优先通过 sessions 服务取会话(agents 缺失也能跑)', async () => {
  const t = tempRoot();
  try {
    const session = { id: 'sess-svc', snapshotEvents: () => [
      { type: 'user/message', seq: 1, data: { role: 'user', content: [{ type: 'text', text: 'hi' }] } },
      { type: 'assistant/message', seq: 2, data: { turn: 1, step: 1, message: { role: 'assistant', content: [{ type: 'text', text: 'yo' }] } } },
    ] };
    const c = { get(n) { return n === 'sessions' ? { list: () => [session] } : n === 'llm' ? stubTickerLlm() : null; } };
    const engine = createMemoryTicker(c, { provider: 'p', model: 'm', turnsPerSummary: 1, dailyWindowDays: 6, memoryEnabled: true, autoCompile: true }, t.paths);
    const res = await engine.tick();
    assert.equal(res.summarized, 1);
    assert.ok(readSummary(t.paths, 'sess-svc'));
  } finally { t.cleanup(); }
});

// ── S3 同步:删除传播 / 孤儿对象回收(prune) ───────────────

function memStore2() {
  const m = new Map();
  return {
    _m: m,
    async get(k) { return m.has(k) ? Buffer.from(m.get(k)) : null; },
    async put(k, b) { m.set(k, Buffer.from(b)); },
    async head(k) { return m.has(k); },
    async delete(k) { return m.delete(k); },
    async list(prefix) { return [...m.keys()].filter((k) => !prefix || k.startsWith(prefix)).map((k) => ({ key: k, size: m.get(k).length })); },
  };
}
function sha256hexText(t) { return createHash('sha256').update(Buffer.from(t)).digest('hex'); }

test('signRequest:带查询参数(ListObjectsV2)时 URL 与规范查询正确', () => {
  const cfg = { endpoint: 'https://s3.example.com', bucket: 'bk', region: 'us-east-1', accessKey: 'AK', secretKey: 'SK', pathStyle: true };
  const s = signRequest(cfg, 'GET', '', Buffer.alloc(0), new Date('2026-11-30T00:00:00Z'), { 'list-type': '2', prefix: 'hana/objects/' });
  assert.match(s.url, /\?list-type=2&prefix=hana%2Fobjects%2F$/);
  assert.match(s.authorization, /^AWS4-HMAC-SHA256 Credential=AK\/20261130/);
});

test('sync prune:删除未被索引引用的孤儿对象,保留被引用的', async () => {
  const t = tempRoot();
  const store = memStore2();
  try {
    mkdirSync(t.paths.memoryDir, { recursive: true });
    writeFileSync(join(t.paths.memoryDir, 'memory.md'), 'A1');
    const e = createSyncEngine(t.paths, store, 'hana');
    await e.push();
    // 手工塞一个孤儿对象(模拟旧版本/历史遗留)
    store._m.set('hana/objects/deadbeef', Buffer.from('old'));
    const r = await e.prune();
    assert.equal(r.deleted, 1);
    assert.ok(r.kept >= 1);
    assert.equal(store._m.has('hana/objects/deadbeef'), false);
  } finally { t.cleanup(); }
});

test('sync push:文件改版后自动回收旧对象,不无限累积', async () => {
  const t = tempRoot();
  const store = memStore2();
  try {
    mkdirSync(t.paths.memoryDir, { recursive: true });
    writeFileSync(join(t.paths.memoryDir, 'memory.md'), 'v1');
    const e = createSyncEngine(t.paths, store, 'hana');
    const h1 = sha256hexText('v1');
    await e.push();
    assert.ok(store._m.has('hana/objects/' + h1));
    writeFileSync(join(t.paths.memoryDir, 'memory.md'), 'v2');
    const h2 = sha256hexText('v2');
    const pushed = await e.push();
    assert.equal(pushed.pruned, 1);
    assert.equal(store._m.has('hana/objects/' + h1), false, '旧版本对象应被回收');
    assert.ok(store._m.has('hana/objects/' + h2), '新版本对象应存在');
  } finally { t.cleanup(); }
});

test('sync:删除文件并 push 后,远端索引移除该文件,对象被回收', async () => {
  const t = tempRoot();
  const store = memStore2();
  try {
    mkdirSync(join(t.paths.memoryDir), { recursive: true });
    writeFileSync(join(t.paths.memoryDir, 'memory.md'), 'keep');
    writeFileSync(join(t.paths.memoryDir, 'facts.md'), 'gone');
    const e = createSyncEngine(t.paths, store, 'hana');
    await e.push();
    const hGone = sha256hexText('gone');
    assert.ok(store._m.has('hana/objects/' + hGone));
    unlinkSync(join(t.paths.memoryDir, 'facts.md'));
    const pushed = await e.push();
    assert.equal(pushed.removed, 1);
    assert.equal(store._m.has('hana/objects/' + hGone), false, '被删文件的 blob 应被回收');
    const idx = await e.readRemoteIndex();
    assert.equal(Boolean(idx.files['memory/facts.md']), false);
  } finally { t.cleanup(); }
});

test('S3 list:解析 ListObjectsV2 XML 并自动翻页', async () => {
  const cfg = { endpoint: 'https://s3.example.com', bucket: 'bk', region: 'us-east-1', accessKey: 'AK', secretKey: 'SK', pathStyle: true };
  const store = createS3Store(cfg);
  const origFetch = global.fetch;
  const calls = [];
  global.fetch = async (url) => {
    calls.push(url);
    const xml = calls.length === 1
      ? '<ListBucketResult><IsTruncated>true</IsTruncated><NextContinuationToken>tok2</NextContinuationToken><Contents><Key>hana/objects/aaa</Key><Size>3</Size></Contents></ListBucketResult>'
      : '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>hana/objects/bbb</Key><Size>5</Size></Contents></ListBucketResult>';
    return { ok: true, status: 200, text: async () => xml };
  };
  try {
    const items = await store.list('hana/objects/');
    assert.deepEqual(items.map((x) => x.key).sort(), ['hana/objects/aaa', 'hana/objects/bbb']);
    assert.ok(calls[0].includes('list-type=2'));
    assert.ok(calls[0].includes('prefix=hana%2Fobjects%2F'));
    assert.ok(calls[1].includes('continuation-token=tok2'));
  } finally { global.fetch = origFetch; }
});

test('startMemoryTicker:优先使用注入后的宿主 ctx 定时器', () => {
  const t = tempRoot();
  try {
    const calls = { timeout: 0, interval: 0 };
    const scoped = {
      get() { return { list: () => [] }; },
      on() { return () => {}; },
      setTimeout() { calls.timeout += 1; return () => {}; },
      setInterval() { calls.interval += 1; return () => {}; },
      effect(fn) { return fn(); },
    };
    const config = { provider: 'p', model: 'm', turnsPerSummary: 3, memoryEnabled: true, autoCompile: true, dailyWindowDays: 6, tickIntervalSeconds: 60 };
    const dispose = startMemoryTicker(scoped, config, t.paths);
    assert.ok(calls.timeout >= 1, '应通过 ctx.setTimeout 调度启动补跑');
    assert.ok(calls.interval >= 1, '应通过 ctx.setInterval 调度轮询');
    dispose();
  } finally { t.cleanup(); }
});

test('callText:max-tokens 截断不作为失败,返回已产出文本', async () => {
  const llm = { async prepareCall() { return { stream() { return (async function* () { yield { type: 'text-delta', index: 0, text: '部分输出' }; yield { type: 'finish', reason: { kind: 'max-tokens' } }; })(); } }; } };
  const out = await callText(llm, { provider: 'p', model: 'm', prompt: 'x' });
  assert.equal(out, '部分输出');
});
