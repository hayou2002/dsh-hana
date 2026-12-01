import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  normalizeCleanupConfig, DEFAULT_CLEANUP_CONFIG, loadCleanupConfig, saveCleanupConfig,
  RETENTION_CHOICES, AUTO_DELETE_CHOICES,
} from '../lib/cleanup/config.js';
import { buildState, humanBytes, restoreArchived, sessionsRoot } from '../lib/cleanup/service.js';
import { registerCleanupRoutes, CLEANUP_PREFIX } from '../lib/cleanup/routes.js';

const DAY = 86400000;

function fakeCtx(now, extra) {
  const sessions = [
    { header: { id: 's-arch', createdAt: now - 10 * DAY, cwd: 'D:/proj/alpha' }, sizeBytes: 2048 },
    { header: { id: 's-proc', createdAt: now - 40 * DAY, cwd: 'D:/proj/beta', origin: 'subagent', delegationDepth: 1 }, sizeBytes: 100 },
    { header: { id: 's-main', createdAt: now, cwd: 'D:/proj/gamma' }, sizeBytes: 500 },
  ];
  return {
    effect(fn) { return fn(); },
    get(name) {
      if (name === 'workspaceRegistry') return { archivedSessionIds: ['s-arch'], unarchiveSession: async () => {} };
      if (name === 'sessionPersistence') return { async list() { return sessions; } };
      return null;
    },
    ...(extra || {}),
  };
}

test('cleanup 配置:默认值与类型收敛', () => {
  assert.deepEqual(normalizeCleanupConfig(undefined), { ...DEFAULT_CLEANUP_CONFIG });
  const c = normalizeCleanupConfig({ retentionDays: '60', autoDeleteArchivedDays: 180, autoEnabled: 1, extra: 'x' });
  assert.equal(c.retentionDays, 60);
  assert.equal(c.autoDeleteArchivedDays, 180);
  assert.equal(c.autoEnabled, true);
  assert.equal(c.extra, undefined);
});

test('cleanup 配置:读写往返(临时目录)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-cleanup-'));
  try {
    assert.deepEqual(loadCleanupConfig(dir), { ...DEFAULT_CLEANUP_CONFIG });
    const saved = saveCleanupConfig(dir, { retentionDays: 14 });
    assert.equal(saved.retentionDays, 14);
    assert.equal(loadCleanupConfig(dir).retentionDays, 14);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('humanBytes 单位换算', () => {
  assert.equal(humanBytes(0), '0 B');
  assert.equal(humanBytes(2048), '2.0 KB');
  assert.equal(humanBytes(1024 * 1024 * 3), '3.0 MB');
  assert.equal(humanBytes(undefined), '');
});

test('buildState:区分归档/过程/普通会话并算出过期数', async () => {
  const now = Date.now();
  const st = await buildState(fakeCtx(now), { retentionDays: 30, autoDeleteArchivedDays: 90 }, {});
  assert.equal(st.sessionsAvailable, true);
  assert.equal(st.archivedCount, 1);
  assert.equal(st.archived[0].id, 's-arch');
  assert.equal(st.recordsCount, 1);
  assert.equal(st.records[0].id, 's-proc');
  assert.equal(st.records[0].expired, true);
  assert.equal(st.expiredRecordsCount, 1);
  assert.equal(st.archivedBytesText, '2.0 KB');
});

test('buildState:会话服务不可用时不崩,归档走文件兜底', async () => {
  const st = await buildState({ get() { return null; } }, { retentionDays: 30, autoDeleteArchivedDays: 90 }, {});
  assert.equal(st.sessionsAvailable, false);
  assert.ok(Array.isArray(st.archived));
});

test('restoreArchived:优先调用 workspaceRegistry.unarchiveSession', async () => {
  let called = null;
  const ctx = { get(n) { return n === 'workspaceRegistry' ? { unarchiveSession: async (id) => { called = id; } } : null; } };
  const r = await restoreArchived(ctx, 's-arch');
  assert.equal(called, 's-arch');
  assert.equal(r.ok, true);
  assert.equal(r.via, 'service');
});

test('路由:注册 prefix 并处理 GET /state', async () => {
  const now = Date.now();
  let spec = null;
  const ctx = {
    inject(_deps, cb) { cb(fakeCtx(now, { webServer: { register(s) { spec = s; return () => {}; } } })); return { dispose() {} }; },
    effect(fn) { return fn(); },
  };
  registerCleanupRoutes(ctx, { root: mkdtempSync(join(tmpdir(), 'dsh-cleanup-root-')) });
  assert.ok(spec, '必须注册路由');
  assert.equal(spec.kind, 'prefix');
  assert.equal(spec.path, CLEANUP_PREFIX);

  let status = 0; let payload = null;
  const res = { writeHead(c) { status = c; }, end(t) { payload = JSON.parse(t); } };
  await spec.handler({ url: CLEANUP_PREFIX + '/state', method: 'GET' }, res);
  assert.equal(status, 200);
  assert.equal(payload.archivedCount, 1);
  assert.deepEqual(payload.choices.retentionChoices, RETENTION_CHOICES);
  assert.deepEqual(payload.choices.autoDeleteChoices, AUTO_DELETE_CHOICES);
});

test('sessionsRoot 指向 <DSH_HOME>/sessions', () => {
  const prev = process.env.DSH_HOME;
  process.env.DSH_HOME = 'C:/fake/dsh';
  try { assert.equal(sessionsRoot(), join('C:/fake/dsh', 'sessions')); }
  finally { if (prev === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = prev; }
});
