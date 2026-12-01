/**
 * 「存储与清理」宿主路由。前缀 /api/dsh-cleanup:
 *   GET  /state            面板状态(归档列表、过程记录占用、配置)
 *   PUT  /config           保存保留期限 / 自动删除阈值(热更新)
 *   POST /archive/restore  { id }         恢复归档会话
 *   POST /archive/delete   { id }         永久删除归档会话(移入回收站)
 *   POST /records/purge    { days? }      清理过期过程记录(默认用配置值)
 *   POST /archive/purge    { days? }      清理过期归档会话(默认用配置值)
 */

import { loadCleanupConfig, saveCleanupConfig, RETENTION_CHOICES, AUTO_DELETE_CHOICES } from './config.js'
import { buildState, restoreArchived, deleteArchived, purgeExpiredRecords, purgeExpiredArchived, batchArchive, deleteRecords } from './service.js'

export const CLEANUP_PREFIX = '/api/dsh-cleanup'

function makeSend(res) {
  return (code, obj) => {
    try {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(obj))
    } catch { /* response already closed */ }
  }
}

async function readBody(req, limit = 1 * 1024 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk)
    size += bytes.length
    if (size > limit) throw new Error('body too large')
    chunks.push(bytes)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text.trim()) return {}
  const parsed = JSON.parse(text)
  return parsed && typeof parsed === 'object' ? parsed : {}
}

const CHOICES = { retentionChoices: RETENTION_CHOICES, autoDeleteChoices: AUTO_DELETE_CHOICES }

export function registerCleanupRoutes(ctx, paths) {
  const hanaRoot = paths && paths.root ? paths.root : ''
  ctx.inject(['webServer'], (cctx) => {
    const ws = cctx.webServer
    if (!ws || typeof ws.register !== 'function') return

    const admit = (req, hostPeer) => {
      try {
        const connection = cctx.get('connection')
        const admission = hostPeer && hostPeer.length
          ? { peer: hostPeer[0] }
          : (connection && typeof connection.admit === 'function' ? connection.admit(req) : undefined)
        if (!admission) return true
        if (admission.rejection) return false
        const kind = admission.peer && admission.peer.principal && admission.peer.principal.kind
        if (kind && kind !== 'owner') return false
        return true
      } catch { return false }
    }

    cctx.effect(() => ws.register({
      kind: 'prefix',
      path: CLEANUP_PREFIX,
      auth: 'required',
      handler: async (req, res, ...hostPeer) => {
        const send = makeSend(res)
        if (!admit(req, hostPeer)) return send(403, { error: 'forbidden' })
        const url = new URL(req.url || '/', 'http://localhost')
        const sub = url.pathname.startsWith(CLEANUP_PREFIX) ? url.pathname.slice(CLEANUP_PREFIX.length) || '/' : '/'
        const method = req.method || 'GET'
        try {
          if (method === 'GET' && sub === '/state') {
            return send(200, await buildState(cctx, loadCleanupConfig(hanaRoot), CHOICES))
          }
          if (method === 'PUT' && sub === '/config') {
            const body = await readBody(req)
            const next = saveCleanupConfig(hanaRoot, body)
            return send(200, { config: next })
          }
          if (method === 'POST' && sub === '/archive/restore') {
            const body = await readBody(req)
            if (!body.id) return send(400, { error: 'expected { id }' })
            return send(200, await restoreArchived(cctx, String(body.id)))
          }
          if (method === 'POST' && sub === '/archive/delete') {
            const body = await readBody(req)
            if (!body.id) return send(400, { error: 'expected { id }' })
            return send(200, await deleteArchived(cctx, String(body.id), hanaRoot))
          }
          if (method === 'POST' && sub === '/records/purge') {
            const body = await readBody(req)
            const days = body.days != null ? Number(body.days) : loadCleanupConfig(hanaRoot).retentionDays
            return send(200, await purgeExpiredRecords(cctx, days, hanaRoot))
          }
          if (method === 'POST' && sub === '/archive/purge') {
            const body = await readBody(req)
            const days = body.days != null ? Number(body.days) : loadCleanupConfig(hanaRoot).autoDeleteArchivedDays
            return send(200, await purgeExpiredArchived(cctx, days, hanaRoot))
          }
          if (method === 'POST' && sub === '/archive/batch') {
            const body = await readBody(req)
            if (!Array.isArray(body.ids)) return send(400, { error: 'expected { action, ids: [] }' })
            const action = String(body.action || '')
            if (action !== 'restore' && action !== 'delete') return send(400, { error: 'action must be restore or delete' })
            return send(200, await batchArchive(cctx, action, body.ids.map(String), hanaRoot))
          }
          if (method === 'POST' && sub === '/records/delete-batch') {
            const body = await readBody(req)
            if (!Array.isArray(body.ids)) return send(400, { error: 'expected { ids: [] }' })
            return send(200, await deleteRecords(cctx, body.ids.map(String), hanaRoot))
          }
          return send(404, { error: 'not found: ' + method + ' ' + sub })
        } catch (err) {
          return send(500, { error: String((err && err.message) || err) })
        }
      },
    }), 'dsh-cleanup: routes')
  })
}
