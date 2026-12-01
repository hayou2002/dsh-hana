/**
 * 「存储与清理」的数据采集与操作。
 *
 * 真实数据源(已核实):
 *   - 归档对话 = workspaceRegistry.archivedSessionIds(持久化在 ~/.dsh/storages/workspace.json)。
 *     恢复 = workspaceRegistry.unarchiveSession(id)(走官方服务,不直接改文件,避免与运行中注册表冲突)。
 *   - 会话实体 = sessionPersistence.list() 的 snapshot(含 header: id/createdAt/cwd/parentSession/origin/delegationDepth
 *     与 sizeBytes/location)。过程记录 = origin==='subagent' 或 delegationDepth>0 或带 parentSession 的会话。
 *
 * 破坏性操作一律"移入回收站"而非直接抹除:进程内 rename 到 <hanaRoot>/cleanup/trash/ 下,
 * 保留可追溯性;失败才回退为删除。
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { homedir } from 'node:os'

const DAY_MS = 24 * 60 * 60 * 1000

export function dshHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

export function sessionsRoot() {
  return join(dshHome(), 'sessions')
}

/** 读取会话快照数组;sessionPersistence 不可用时返回 null。 */
async function listSnapshots(ctx) {
  const sp = ctx.get ? ctx.get('sessionPersistence') : null
  if (!sp || typeof sp.list !== 'function') return null
  try { return await sp.list() } catch { return null }
}

/** 从 workspace.json 兜底读归档集合(服务不可用时)。 */
function readArchivedFromFile() {
  try {
    const p = join(dshHome(), 'storages', 'workspace.json')
    const data = JSON.parse(readFileSync(p, 'utf-8'))
    const ids = data && data.global && data.global.archivedSessionIds
    return Array.isArray(ids) ? ids.slice() : []
  } catch { return [] }
}

/** 会话快照的磁盘目录(优先 location,其次文件系统查找)。 */
function resolveSessionDir(info) {
  if (info && info.dir) return info.dir
  if (!info || !info.id) return null
  const root = sessionsRoot()
  try {
    for (const slug of readdirSync(root)) {
      const cand = join(root, slug, info.id)
      try { if (statSync(cand).isDirectory()) return cand } catch { /* next */ }
    }
  } catch { /* no sessions root */ }
  return null
}

/** 把 snapshot 归一为干净对象。 */
function snapshotInfo(snap) {
  const h = snap && snap.header ? snap.header : {}
  let sizeBytes = typeof snap?.sizeBytes === 'number' ? snap.sizeBytes : null
  let mtimeMs = h.createdAt || null
  let dir = null
  const loc = snap && snap.location
  if (loc && typeof loc.path === 'string' && loc.path) {
    dir = dirname(loc.path)
    try {
      const st = statSync(loc.path)
      if (sizeBytes == null) sizeBytes = st.size
      mtimeMs = st.mtimeMs
    } catch { /* ignore */ }
  }
  return {
    id: h.id,
    cwd: h.cwd || '',
    createdAt: h.createdAt || null,
    origin: h.origin || null,
    parentSession: h.parentSession || null,
    delegationDepth: typeof h.delegationDepth === 'number' ? h.delegationDepth : 0,
    isProcess: h.origin === 'subagent' || (typeof h.delegationDepth === 'number' && h.delegationDepth > 0) || Boolean(h.parentSession),
    sizeBytes,
    mtimeMs,
    dir,
  }
}

/** 归档集合:优先 workspaceRegistry 服务,其次 workspace.json。 */
function archivedIdsOf(ctx) {
  const ws = ctx.get ? ctx.get('workspaceRegistry') : null
  if (ws && ws.archivedSessionIds) {
    try { return Array.from(ws.archivedSessionIds) } catch { /* fall */ }
  }
  return readArchivedFromFile()
}

function titleOf(info) {
  if (!info) return ''
  if (info.cwd) {
    const b = basename(info.cwd)
    if (b) return b
  }
  return info.id ? String(info.id).replace(/^session-/, '').slice(0, 12) : ''
}

/**
 * 读取 DSH projection 缓存(~/.dsh/storages/session_projcache/sessions/<id>.json)里的:
 *   - title  : 会话标题(session/title 投影,record.rows.title.val)
 *   - label  : 子代理标签(record.rows.subagent.val.identity.label)
 *   - cwd    : 工作目录(record.identity.cwd)
 * 这些是 DSH 侧边栏展示会话名所用的同一份数据。
 */
function readProjMeta(id) {
  if (!id) return null
  try {
    const p = join(dshHome(), 'storages', 'session_projcache', 'sessions', String(id) + '.json')
    const data = JSON.parse(readFileSync(p, 'utf-8'))
    const record = data && data.record ? data.record : {}
    const rows = record.rows || {}
    const title = rows.title && rows.title.val ? String(rows.title.val) : ''
    const label = rows.subagent && rows.subagent.val && rows.subagent.val.identity && rows.subagent.val.identity.label
      ? String(rows.subagent.val.identity.label) : ''
    const cwd = record.identity && record.identity.cwd ? String(record.identity.cwd) : ''
    return { title, label, cwd }
  } catch { return null }
}

/** sessionId → 工作区名称(来自 workspace 注册表的 tables.workspaces[wid].sessionIds)。 */
function readWorkspaceMap() {
  const map = new Map()
  try {
    const p = join(dshHome(), 'storages', 'workspace.json')
    const data = JSON.parse(readFileSync(p, 'utf-8'))
    const tables = data && data.tables && data.tables.workspaces ? data.tables.workspaces : {}
    for (const wid of Object.keys(tables)) {
      const rec = tables[wid]
      if (!rec || !Array.isArray(rec.sessionIds)) continue
      const title = rec.title || (rec.path ? basename(rec.path) : '')
      for (const sid of rec.sessionIds) map.set(sid, title)
    }
  } catch { /* ignore */ }
  return map
}

/** 计算一条会话的展示信息:工作区名 + 对话名称。 */
function displayOf(id, info, wsMap) {
  const meta = readProjMeta(id)
  const cwd = (meta && meta.cwd) || (info && info.cwd) || ''
  const workspace = wsMap.get(id) || (cwd ? basename(cwd) : '')
  const name = (info && info.isProcess && meta && meta.label) ? meta.label : ((meta && meta.title) || '')
  return { workspace, name }
}

export function humanBytes(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return ''
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let v = n, i = 0
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++ }
  return (i === 0 ? v.toFixed(0) : v.toFixed(1)) + ' ' + units[i]
}

/** 组装面板状态。 */
export async function buildState(ctx, config, choices) {
  const snaps = await listSnapshots(ctx)
  const sessions = (snaps || []).map(snapshotInfo)
  const byId = new Map(sessions.map((s) => [s.id, s]))
  const archivedIds = archivedIdsOf(ctx)
  const wsMap = readWorkspaceMap()
  const now = Date.now()

  const archived = archivedIds.map((id) => {
    const s = byId.get(id)
    const base = s || { id, exists: false }
    const disp = displayOf(id, s, wsMap)
    return {
      id,
      workspace: disp.workspace,
      name: disp.name || '未命名对话',
      title: disp.name || disp.workspace || '未命名对话',
      cwd: base.cwd || '',
      sizeBytes: typeof base.sizeBytes === 'number' ? base.sizeBytes : null,
      sizeText: humanBytes(base.sizeBytes),
      createdAt: base.createdAt || null,
      exists: Boolean(s),
      ageDays: s && s.mtimeMs ? Math.floor((now - s.mtimeMs) / DAY_MS) : null,
    }
  }).filter((a) => a.exists) // 已删除/不存在的归档不再展示
  archived.sort((a, b) => (b.sizeBytes || 0) - (a.sizeBytes || 0))

  const records = sessions.filter((s) => s.isProcess)
  const recordsBytes = records.reduce((a, s) => a + (s.sizeBytes || 0), 0)
  const archivedBytes = archived.reduce((a, s) => a + (s.sizeBytes || 0), 0)
  const retentionMs = (config.retentionDays || 0) * DAY_MS
  const autoDeleteMs = (config.autoDeleteArchivedDays || 0) * DAY_MS

  const recordItems = records
    .slice()
    .sort((a, b) => (b.sizeBytes || 0) - (a.sizeBytes || 0))
    .slice(0, 100)
    .map((s) => {
      const disp = displayOf(s.id, s, wsMap)
      return {
        id: s.id,
        workspace: disp.workspace,
        name: disp.name || '过程记录',
        title: disp.name || disp.workspace || '过程记录',
        cwd: s.cwd || '',
        sizeBytes: s.sizeBytes,
        sizeText: humanBytes(s.sizeBytes),
        createdAt: s.createdAt || null,
        ageDays: s.mtimeMs ? Math.floor((now - s.mtimeMs) / DAY_MS) : null,
        expired: Boolean(retentionMs > 0 && s.mtimeMs && now - s.mtimeMs > retentionMs),
        parentSession: s.parentSession || null,
      }
    })

  const expiredRecords = records.filter((s) => retentionMs > 0 && s.mtimeMs && now - s.mtimeMs > retentionMs)
  const expiredArchived = archived.filter((a) => autoDeleteMs > 0 && a.ageDays != null && a.ageDays * DAY_MS > autoDeleteMs)

  return {
    config: { ...config },
    choices: choices || {},
    sessionsAvailable: Boolean(snaps),
    sessionsRoot: sessionsRoot(),
    archivedCount: archived.length,
    archivedBytes,
    archivedBytesText: humanBytes(archivedBytes),
    archived,
    recordsCount: records.length,
    recordsBytes,
    recordsBytesText: humanBytes(recordsBytes),
    expiredRecordsCount: expiredRecords.length,
    expiredArchivedCount: expiredArchived.length,
    records: recordItems,
    totalSessions: sessions.length,
  }
}

/** 把目录移入回收站(rename;失败则删除)。 */
function moveToTrash(dir, hanaRoot, id) {
  if (!dir || !existsSync(dir)) return { id, moved: false, reason: 'not-found' }
  const trashDir = join(hanaRoot, 'cleanup', 'trash')
  try { mkdirSync(trashDir, { recursive: true }) } catch { /* ignore */ }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const dest = join(trashDir, stamp + '-' + String(id).replace(/[^a-zA-Z0-9._-]/g, '_'))
  try {
    renameSync(dir, dest)
    return { id, moved: true, to: dest }
  } catch {
    try {
      rmSync(dir, { recursive: true, force: true })
      return { id, moved: true, to: null, removed: true }
    } catch (err2) {
      return { id, moved: false, reason: String((err2 && err2.message) || err2) }
    }
  }
}

/** 恢复一个归档会话(从归档集合移除,不改会话内容)。 */
export async function restoreArchived(ctx, id) {
  const ws = ctx.get ? ctx.get('workspaceRegistry') : null
  if (ws && typeof ws.unarchiveSession === 'function') {
    await ws.unarchiveSession(id)
    return { ok: true, id, via: 'service' }
  }
  const p = join(dshHome(), 'storages', 'workspace.json')
  const data = JSON.parse(readFileSync(p, 'utf-8'))
  const ids = (data.global && data.global.archivedSessionIds) || []
  data.global.archivedSessionIds = ids.filter((x) => x !== id)
  writeFileSync(p, JSON.stringify(data, null, 2), 'utf-8')
  return { ok: true, id, via: 'file' }
}

/**
 * 从 workspace 注册表彻底移除一个会话(只用 workspace 公开 API,不手改内部状态):
 *   1) 对每个工作区调用 entity.detachSession(id) —— 持久化地把该会话从 sessionIds 记账摘除;
 *   2) 记账摘除后再 unarchiveSession(id) 移出归档集合。
 * 顺序保证:先断工作区记账、再取消归档,因此绝不会出现"取消归档→回到工作区"。
 * 未在任何工作区记账的归档会话保持隐藏(由 buildState 过滤不存在项)。
 */
async function forgetSession(ctx, id) {
  const ws = ctx.get ? ctx.get('workspaceRegistry') : null
  if (!ws) return false
  try {
    const entities = typeof ws.list === 'function' ? ws.list() : []
    for (const entity of entities) {
      try { if (entity && typeof entity.detachSession === 'function') await entity.detachSession(id) } catch { /* 单个工作区失败不影响其它 */ }
    }
  } catch { /* ignore */ }
  try { if (typeof ws.unarchiveSession === 'function') await ws.unarchiveSession(id) } catch { /* ignore */ }
  return true
}

/** 永久删除一个归档会话:移入回收站 + 从注册表移除记账(不回工作区)。 */
export async function deleteArchived(ctx, id, hanaRoot) {
  const snaps = await listSnapshots(ctx)
  let info = null
  if (snaps) info = snaps.map(snapshotInfo).find((s) => s.id === id) || null
  const res = moveToTrash(resolveSessionDir(info || { id }), hanaRoot, id)
  let forgot = false
  try { forgot = await forgetSession(ctx, id) } catch { forgot = false }
  return { ...res, forgot }
}

/** 清理超过保留期限的过程记录(子代理/工作流会话),移入回收站。 */
export async function purgeExpiredRecords(ctx, days, hanaRoot) {
  const snaps = await listSnapshots(ctx)
  if (!snaps) return { ok: false, reason: 'sessionPersistence 不可用', removed: [], bytes: 0, count: 0 }
  const now = Date.now()
  const limitMs = Math.max(0, Number(days) || 0) * DAY_MS
  if (!limitMs) return { ok: true, removed: [], bytes: 0, count: 0 }
  const removed = []
  let bytes = 0
  for (const snap of snaps) {
    const info = snapshotInfo(snap)
    if (!info.isProcess) continue
    if (!info.mtimeMs || now - info.mtimeMs <= limitMs) continue
    const r = moveToTrash(resolveSessionDir(info), hanaRoot, info.id)
    if (r.moved) { removed.push(info.id); bytes += info.sizeBytes || 0 }
  }
  return { ok: true, removed, bytes, count: removed.length }
}

/** 清理超过阈值的归档会话,移入回收站。 */
export async function purgeExpiredArchived(ctx, days, hanaRoot) {
  const limitMs = Math.max(0, Number(days) || 0) * DAY_MS
  if (!limitMs) return { ok: true, removed: [], bytes: 0, count: 0 }
  const snaps = await listSnapshots(ctx)
  if (!snaps) return { ok: false, reason: 'sessionPersistence 不可用', removed: [], bytes: 0, count: 0 }
  const infoById = new Map(snaps.map(snapshotInfo).map((s) => [s.id, s]))
  const archivedIds = archivedIdsOf(ctx)
  const now = Date.now()
  const removed = []
  let bytes = 0
  for (const id of archivedIds) {
    const info = infoById.get(id)
    if (!info || !info.mtimeMs) continue
    if (now - info.mtimeMs <= limitMs) continue
    const r = await deleteArchived(ctx, id, hanaRoot)
    if (r.moved) { removed.push(id); bytes += info.sizeBytes || 0 }
  }
  return { ok: true, removed, bytes, count: removed.length }
}

/** 批量恢复/删除归档对话。action: 'restore' | 'delete'。 */
export async function batchArchive(ctx, action, ids, hanaRoot) {
  const results = []
  for (const id of (Array.isArray(ids) ? ids : [])) {
    try {
      if (action === 'restore') {
        await restoreArchived(ctx, id)
        results.push({ id, ok: true })
      } else if (action === 'delete') {
        const r = await deleteArchived(ctx, id, hanaRoot)
        results.push({ id, ok: r.moved !== false })
      } else {
        throw new Error('unknown action: ' + action)
      }
    } catch (e) {
      results.push({ id, ok: false, error: String((e && e.message) || e) })
    }
  }
  return { ok: true, action, count: results.filter((r) => r.ok).length, results }
}

/** 批量清理过程记录(移入回收站)。 */
export async function deleteRecords(ctx, ids, hanaRoot) {
  const snaps = await listSnapshots(ctx)
  const infoById = new Map((snaps || []).map(snapshotInfo).map((s) => [s.id, s]))
  const removed = []
  let bytes = 0
  for (const id of (Array.isArray(ids) ? ids : [])) {
    const info = infoById.get(id) || { id }
    const r = moveToTrash(resolveSessionDir(info), hanaRoot, id)
    if (r.moved) {
      try { await forgetSession(ctx, id) } catch { /* ignore */ }
      removed.push(id); bytes += info.sizeBytes || 0
    }
  }
  return { ok: true, removed, bytes, count: removed.length }
}
