/**
 * 设置面板的宿主路由。
 *
 * 本版 DSH 用 Node req/res 风格的 ctx.webServer.register({ kind:'prefix', path, auth, handler })。
 * 端点(前缀 /api/dsh-hana):
 *   GET  /state     面板一次性状态
 *   PUT  /config    合并保存配置(热更新)
 *   PUT  /pins      替换置顶
 *   PUT  /memory    写入汇编记忆段
 *   PUT  /experience 替换经验库
 *   GET  /models    列出 DSH 已配置的 provider 与模型
 *   GET  /sync      同步配置(脱敏)
 *   PUT  /sync      保存同步配置
 *   POST /sync/{push|pull|merge}
 *   POST /compile   立即整理一次(触发调度器 tick,便于验证/临时补跑)
 *   GET  /ticker    调度器健康状态
 */

import { readFileSync } from 'node:fs'
import { readPinnedMemoryItems, replacePinnedMemoryItems } from './memory/pinned.js'
import { readCompiledMemory, writeCompiledMemory } from './memory/store.js'
import { loadFacts } from './memory/facts.js'
import { readCategories, writeCategories } from './memory/experience.js'
import { saveUserConfig } from './memory/config-store.js'
import { loadSyncConfig, saveSyncConfig, maskSyncConfig } from './sync/engine.js'
import { createSyncEngine } from './sync/engine.js'
import { createS3Store } from './sync/s3.js'
import { syncStatePath } from './sync/engine.js'

export const API_PREFIX = '/api/dsh-hana'

export function buildState(paths, runtimeConfig, tickerRef) {
  const pins = readPinnedMemoryItems(paths)
  const memory = readCompiledMemory(paths)
  const facts = loadFacts(paths)
  let lastSyncAt = null
  try { lastSyncAt = JSON.parse(readFileSync(syncStatePath(paths), 'utf-8')).lastSyncAt || null } catch { /* none */ }
  let ticker = { ready: false, resolved: false, error: null, health: null }
  try {
    const engine = tickerRef && tickerRef.engine
    ticker = {
      ready: Boolean(engine),
      resolved: Boolean(tickerRef && tickerRef.resolved),
      error: (tickerRef && tickerRef.error) || null,
      health: engine && typeof engine.getHealth === 'function' ? engine.getHealth() : null,
    }
  } catch { /* 观测失败不影响状态接口 */ }
  return {
    config: { ...runtimeConfig },
    pins: pins.map((item) => ({ id: item.id, content: item.content })),
    memory,
    facts: { count: facts.facts.length, items: facts.facts.slice(-80) },
    experience: readCategories(paths),
    sync: { config: maskSyncConfig(loadSyncConfig(paths)), lastSyncAt },
    ticker,
    meta: { root: paths.root },
  }
}

function makeSend(res) {
  return (code, obj) => {
    try {
      res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(obj))
    } catch { /* response already closed */ }
  }
}

async function readBody(req, limit = 2 * 1024 * 1024) {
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

export function registerSettingsRoutes(ctx, paths, runtimeConfig, tickerRef) {
  ctx.inject(['webServer'], (cctx) => {
    const ws = cctx.webServer
    if (!ws || typeof ws.register !== 'function') return

    const admit = (req, hostPeer) => {
      try {
        const connection = cctx.get('connection')
        let admission = hostPeer && hostPeer.length ? { peer: hostPeer[0] } : (connection && typeof connection.admit === 'function' ? connection.admit(req) : undefined)
        if (!admission) return true
        if (admission.rejection) return false
        const kind = admission.peer && admission.peer.principal && admission.peer.principal.kind
        if (kind && kind !== 'owner') return false
        return true
      } catch { return false }
    }

    cctx.effect(() => ws.register({
      kind: 'prefix',
      path: API_PREFIX,
      auth: 'required',
      handler: async (req, res, ...hostPeer) => {
        const send = makeSend(res)
        if (!admit(req, hostPeer)) return send(403, { error: 'forbidden' })
        const url = new URL(req.url || '/', 'http://localhost')
        const sub = url.pathname.startsWith(API_PREFIX) ? url.pathname.slice(API_PREFIX.length) || '/' : '/'
        const method = req.method || 'GET'

        try {
          if (method === 'GET' && sub === '/state') {
            try { if (tickerRef && typeof tickerRef.ensure === 'function' && !tickerRef.engine) tickerRef.ensure(cctx) } catch { /* 兜底启动失败不影响状态读取 */ }
            return send(200, buildState(paths, runtimeConfig, tickerRef))
          }

          if (method === 'GET' && sub === '/ticker') {
            try { if (tickerRef && typeof tickerRef.ensure === 'function' && !tickerRef.engine) tickerRef.ensure(cctx) } catch { /* ignore */ }
            const engine = tickerRef && tickerRef.engine
            return send(200, { ready: Boolean(engine), health: engine && typeof engine.getHealth === 'function' ? engine.getHealth() : null })
          }

          if (method === 'POST' && sub === '/compile') {
            const engine = tickerRef && tickerRef.engine
            if (!engine || typeof engine.tick !== 'function') return send(503, { error: '记忆调度器尚未就绪' })
            const result = await engine.tick({ force: true })
            return send(200, { ok: true, result })
          }

          if (method === 'GET' && sub === '/models') {
            const llm = cctx.get('llm')
            const active = { provider: runtimeConfig.provider, model: runtimeConfig.model }
            if (!llm || typeof llm.listProviders !== 'function') return send(200, { providers: [], active })
            const out = []
            let providers = []
            try { providers = llm.listProviders() || [] } catch { providers = [] }
            for (const p of providers) {
              const id = String(p.id || p.provider || p.name || '')
              const label = String(p.displayName || p.name || p.id || id)
              let models = []
              try {
                const list = await llm.listModels(id)
                models = (list || []).map((m) => ({ id: String(m.id || m.model || ''), name: String(m.name || m.displayName || m.id || m.model || '') })).filter((m) => m.id)
              } catch { models = [] }
              out.push({ id, label, models })
            }
            return send(200, { providers: out, active })
          }

          if (method === 'PUT' && sub === '/config') {
            const body = await readBody(req)
            const merged = saveUserConfig(paths.root, body)
            Object.assign(runtimeConfig, merged)
            return send(200, { config: { ...runtimeConfig } })
          }

          if (method === 'PUT' && sub === '/pins') {
            const body = await readBody(req)
            if (!Array.isArray(body.items)) return send(400, { error: 'expected { items: string[] }' })
            const saved = replacePinnedMemoryItems(paths, body.items.map((x) => String(x)))
            return send(200, { pins: saved.map((i) => ({ id: i.id, content: i.content })) })
          }

          if (method === 'PUT' && sub === '/memory') {
            const body = await readBody(req)
            if (!body.sections || typeof body.sections !== 'object') return send(400, { error: 'expected { sections: object }' })
            const current = readCompiledMemory(paths)
            const next = { ...current }
            for (const key of ['facts', 'today', 'week', 'longterm']) if (typeof body.sections[key] === 'string') next[key] = body.sections[key]
            writeCompiledMemory(paths, next)
            return send(200, { memory: readCompiledMemory(paths) })
          }

          if (method === 'PUT' && sub === '/experience') {
            const body = await readBody(req)
            if (!Array.isArray(body.categories)) return send(400, { error: 'expected { categories: [...] }' })
            writeCategories(paths, body.categories)
            return send(200, { experience: readCategories(paths) })
          }

          if (sub === '/sync' && method === 'GET') return send(200, { config: maskSyncConfig(loadSyncConfig(paths)) })
          if (sub === '/sync' && method === 'PUT') {
            const body = await readBody(req)
            const current = loadSyncConfig(paths) || {}
            const nextConfig = Object.assign({}, current)
            for (const k of ['endpoint', 'bucket', 'region', 'prefix', 'accessKey', 'secretKey', 'pathStyle', 'enabled']) if (body[k] !== undefined) nextConfig[k] = body[k]
            saveSyncConfig(paths, nextConfig)
            return send(200, { config: maskSyncConfig(nextConfig) })
          }
          if (method === 'POST' && (sub === '/sync/push' || sub === '/sync/pull' || sub === '/sync/merge' || sub === '/sync/prune')) {
            const op = sub.slice('/sync/'.length)
            const cfg = loadSyncConfig(paths)
            if (!cfg || !cfg.endpoint || !cfg.bucket || !cfg.accessKey || !cfg.secretKey) return send(400, { error: '请先在设置里填写 S3 配置' })
            const store = createS3Store(cfg)
            const engine = createSyncEngine(paths, store, cfg.prefix || 'hana')
            const result = await engine[op]()
            return send(200, { ok: true, result })
          }

          return send(404, { error: 'not found: ' + method + ' ' + sub })
        } catch (err) {
          return send(500, { error: String(err && err.message ? err.message : err) })
        }
      },
    }), 'dsh-hana: settings routes')
  })
}
