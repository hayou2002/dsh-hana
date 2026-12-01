/**
 * S3 增量同步引擎(参考思源笔记的「哈希对象 + 索引」方案)。
 *
 * 远端布局(prefix 下):
 *   index.json            { version, updatedAt, files: { relPath: {hash,size} } }
 *   objects/{sha256}      文件内容(CAS,天然去重,只传变化)
 *
 * 本地:
 *   sync/config.json      S3 连接配置
 *   sync/state.json       上次同步后的 { relPath: hash },用于三方判断
 *
 * 增量:只上传 hash 变化的 blob;pull 时本地未改则覆盖、双方都改则保留本地并把远端另存 *.remote-时间戳。
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const TRACKED = ['memory', 'experience.md', 'experience', 'cards']

function ensureDir(p) { mkdirSync(p, { recursive: true }) }
function atomic(path, data) { ensureDir(dirname(path)); const tmp = path + '.tmp-' + process.pid + '-' + Date.now(); writeFileSync(tmp, data); renameSync(tmp, path) }
function sha(buf) { return createHash('sha256').update(buf).digest('hex') }

export function syncConfigPath(paths) { return join(paths.syncDir, 'config.json') }
export function syncStatePath(paths) { return join(paths.syncDir, 'state.json') }

export function loadSyncConfig(paths) {
  try { return JSON.parse(readFileSync(syncConfigPath(paths), 'utf-8')) } catch (e) { if (e && e.code === 'ENOENT') return null; if (e instanceof SyntaxError) return null; throw e }
}
export function saveSyncConfig(paths, cfg) {
  ensureDir(paths.syncDir)
  atomic(syncConfigPath(paths), JSON.stringify(cfg, null, 2) + '\n')
  return cfg
}
export function maskSyncConfig(cfg) {
  if (!cfg) return null
  return { endpoint: cfg.endpoint || '', bucket: cfg.bucket || '', region: cfg.region || '', prefix: cfg.prefix || '', accessKey: cfg.accessKey || '', pathStyle: cfg.pathStyle !== false, secretSet: Boolean(cfg.secretKey), enabled: Boolean(cfg.enabled) }
}

function loadState(paths) {
  try { const d = JSON.parse(readFileSync(syncStatePath(paths), 'utf-8')); return d && typeof d === 'object' ? d : { lastIndex: {} } } catch (e) { if (e && e.code === 'ENOENT') return { lastIndex: {} }; if (e instanceof SyntaxError) return { lastIndex: {} }; throw e }
}
function saveState(paths, state) { ensureDir(paths.syncDir); atomic(syncStatePath(paths), JSON.stringify(state, null, 2) + '\n') }

function walk(absDir, relDir, out) {
  let names
  try { names = readdirSync(absDir) } catch (e) { if (e && e.code === 'ENOENT') return; throw e }
  for (const name of names) {
    if (name.startsWith('.')) continue
    const abs = join(absDir, name)
    const rel = relDir ? relDir + '/' + name : name
    let st
    try { st = statSync(abs) } catch { continue }
    if (st.isDirectory()) walk(abs, rel, out)
    else if (st.isFile()) out.push(rel)
  }
}

/** 本地受跟踪文件清单:relPath -> {hash,size} */
export function localManifest(paths) {
  const files = {}
  for (const item of TRACKED) {
    const abs = join(paths.root, item)
    if (!existsSync(abs)) continue
    const st = statSync(abs)
    if (st.isDirectory()) {
      const rels = []
      walk(abs, item, rels)
      for (const rel of rels) {
        const buf = readFileSync(join(paths.root, rel))
        files[rel] = { hash: sha(buf), size: buf.length }
      }
    } else if (st.isFile()) {
      const buf = readFileSync(abs)
      files[item] = { hash: sha(buf), size: buf.length }
    }
  }
  return files
}

function safeRel(rel) {
  return typeof rel === 'string' && rel && !rel.includes('..') && !/^([a-zA-Z]:|\/)/.test(rel)
}

/**
 * @param {ReturnType<import('../memory/paths.js').memoryPaths>} paths
 * @param {{get:(k:string)=>Promise<Buffer|null>, put:(k:string,b:Buffer,ct?:string)=>Promise<any>, head?:(k:string)=>Promise<boolean>}} store
 * @param {string} prefix
 */
export function createSyncEngine(paths, store, prefix) {
  const pfx = String(prefix || '').replace(/^\/+|\/+$/g, '')
  const indexKey = (pfx ? pfx + '/' : '') + 'index.json'
  const objPrefix = (pfx ? pfx + '/' : '') + 'objects/'
  const objKey = (hash) => objPrefix + hash

  async function readRemoteIndex() {
    const buf = await store.get(indexKey)
    if (!buf) return { version: 1, updatedAt: null, files: {} }
    try { const d = JSON.parse(buf.toString('utf-8')); return d && d.files ? d : { version: 1, updatedAt: null, files: {} } } catch { return { version: 1, updatedAt: null, files: {} } }
  }
  async function writeRemoteIndex(idx) {
    idx.updatedAt = new Date().toISOString()
    await store.put(indexKey, Buffer.from(JSON.stringify(idx, null, 2)), 'application/json')
  }
  async function ensureObject(hash, buf) {
    if (store.head) { try { if (await store.head(objKey(hash))) return } catch { /* fall through to put */ } }
    await store.put(objKey(hash), buf)
  }

  async function push() {
    const local = localManifest(paths)
    const remote = await readRemoteIndex()
    const beforeHashes = new Set(Object.values(remote.files).map((f) => f && f.hash).filter(Boolean))
    const uploaded = []
    for (const rel of Object.keys(local)) {
      const entry = local[rel]
      if (!remote.files[rel] || remote.files[rel].hash !== entry.hash) {
        const buf = readFileSync(join(paths.root, rel))
        await ensureObject(entry.hash, buf)
        remote.files[rel] = { hash: entry.hash, size: entry.size }
        uploaded.push(rel)
      }
    }
    const removed = []
    for (const rel of Object.keys(remote.files)) {
      if (!local[rel]) { delete remote.files[rel]; removed.push(rel) }
    }
    await writeRemoteIndex(remote)
    saveState(paths, { lastIndex: local, lastSyncAt: new Date().toISOString() })
    // 回收:本次不再被索引引用的对象(文件被删/改产生的新旧版本)直接删除,
    // 避免 S3 里无限累积旧 blob。删除失败不阻断 push(下次 prune 还能兜底)。
    let pruned = 0
    if (typeof store.delete === 'function') {
      const after = new Set(Object.values(remote.files).map((f) => f && f.hash).filter(Boolean))
      for (const hash of beforeHashes) {
        if (after.has(hash)) continue
        try { await store.delete(objKey(hash)); pruned += 1 } catch { /* ignore */ }
      }
    }
    return { uploaded: uploaded.length, removed: removed.length, pruned, total: Object.keys(local).length }
  }

  async function pull() {
    const remote = await readRemoteIndex()
    const local = localManifest(paths)
    const baseline = loadState(paths).lastIndex || {}
    const conflicts = []
    let written = 0
    let deleted = 0
    for (const rel of Object.keys(remote.files)) {
      if (!safeRel(rel)) continue
      const rHash = remote.files[rel].hash
      const lHash = local[rel] ? local[rel].hash : null
      if (lHash === rHash) continue
      const buf = await store.get(objKey(rHash))
      if (!buf) continue
      if (lHash === null) {
        atomic(join(paths.root, rel), buf); written++
      } else if (baseline[rel] && baseline[rel].hash === lHash) {
        atomic(join(paths.root, rel), buf); written++
      } else {
        const ts = new Date().toISOString().replace(/[:.]/g, '-')
        atomic(join(paths.root, rel + '.remote-' + ts), buf); conflicts.push(rel)
      }
    }
    for (const rel of Object.keys(baseline)) {
      if (rel in remote.files) continue
      if (!safeRel(rel)) continue
      const lHash = local[rel] ? local[rel].hash : null
      if (lHash && baseline[rel].hash === lHash) {
        try { unlinkSync(join(paths.root, rel)); deleted++ } catch {}
      }
    }
    saveState(paths, { lastIndex: remote.files, lastSyncAt: new Date().toISOString() })
    return { written, deleted, conflicts }
  }

  async function merge() {
    const pulled = await pull()
    const pushed = await push()
    return { pulled, pushed }
  }

  /**
   * 清理远端孤儿对象:列出 objects/ 下所有 key,删除没有被当前索引引用的。
   * 用于清理历史遗留(如旧版本 CAS 未回收)与中断残留。需要 store.list + delete。
   */
  async function prune() {
    if (typeof store.list !== 'function' || typeof store.delete !== 'function') {
      return { skipped: true, reason: 'store_no_list_delete' }
    }
    const remote = await readRemoteIndex()
    const referenced = new Set(Object.values(remote.files || {}).map((f) => f && f.hash).filter(Boolean))
    const entries = await store.list(objPrefix)
    let deleted = 0
    let kept = 0
    let bytes = 0
    for (const e of entries) {
      if (!e || typeof e.key !== 'string' || !e.key.startsWith(objPrefix)) continue
      const hash = e.key.slice(objPrefix.length)
      if (!hash || hash.includes('/')) continue
      if (referenced.has(hash)) { kept += 1; continue }
      try { await store.delete(e.key); deleted += 1; bytes += Number(e.size) || 0 } catch { /* ignore */ }
    }
    return { deleted, kept, bytes }
  }

  return { push, pull, merge, prune, readRemoteIndex }
}
