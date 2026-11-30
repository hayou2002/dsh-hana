/**
 * 设置面板的宿主路由(同源 fetch,cookie 鉴权)。
 *
 * GET  /api/dsh-hana/state       面板一次性拿全量状态
 * PUT  /api/dsh-hana/config      合并保存配置(热更新 runtimeConfig)
 * PUT  /api/dsh-hana/pins        整体替换置顶记忆
 * PUT  /api/dsh-hana/memory      写入指定记忆段
 * PUT  /api/dsh-hana/experience  整体替换经验库
 */

import { jsonResponse, readJsonBody } from './http.js'
import { readPinnedMemoryItems, replacePinnedMemoryItems } from './memory/pinned.js'
import { readCompiledMemory, writeCompiledMemory } from './memory/store.js'
import { loadFacts } from './memory/facts.js'
import { readCategories, writeCategories } from './memory/experience.js'
import { saveUserConfig } from './memory/config-store.js'

export function buildState(paths, runtimeConfig) {
  const pins = readPinnedMemoryItems(paths)
  const memory = readCompiledMemory(paths)
  const facts = loadFacts(paths)
  return {
    config: { ...runtimeConfig },
    pins: pins.map((item) => ({ id: item.id, content: item.content })),
    memory,
    facts: { count: facts.facts.length, items: facts.facts.slice(-80) },
    experience: readCategories(paths),
    meta: { root: paths.root },
  }
}

/**
 * @param {any} ctx host context
 * @param {ReturnType<import('./memory/paths.js').memoryPaths>} paths
 * @param {Record<string, any>} runtimeConfig 可变配置对象(tick 与路由共享)
 */
export function registerSettingsRoutes(ctx, paths, runtimeConfig) {
  ctx.inject(['connection'], (cctx) => {
    const register = cctx.connection && cctx.connection.fetch && cctx.connection.fetch.register
    if (typeof register !== 'function') return

    const mount = (spec, label) => cctx.effect(() => register(spec), label)

    mount({
      path: '/api/dsh-hana/state',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async () => jsonResponse(200, buildState(paths, runtimeConfig)),
    }, 'dsh-hana: state route')

    mount({
      path: '/api/dsh-hana/config',
      methods: ['PUT'],
      requestBody: 'buffered',
      fetch: async (request) => {
        const body = await readJsonBody(request)
        if (!body || typeof body !== 'object' || Array.isArray(body)) return jsonResponse(400, { error: 'expected object' })
        const merged = saveUserConfig(paths.root, body)
        Object.assign(runtimeConfig, merged)
        return jsonResponse(200, { config: { ...runtimeConfig } })
      },
    }, 'dsh-hana: config route')

    mount({
      path: '/api/dsh-hana/pins',
      methods: ['PUT'],
      requestBody: 'buffered',
      fetch: async (request) => {
        const body = await readJsonBody(request)
        const items = body && Array.isArray(body.items) ? body.items.map((x) => String(x)).filter((x) => x.trim()) : null
        if (!items) return jsonResponse(400, { error: 'expected { items: string[] }' })
        const saved = replacePinnedMemoryItems(paths, items)
        return jsonResponse(200, { pins: saved.map((i) => ({ id: i.id, content: i.content })) })
      },
    }, 'dsh-hana: pins route')

    mount({
      path: '/api/dsh-hana/memory',
      methods: ['PUT'],
      requestBody: 'buffered',
      fetch: async (request) => {
        const body = await readJsonBody(request)
        const sections = body && body.sections && typeof body.sections === 'object' ? body.sections : null
        if (!sections) return jsonResponse(400, { error: 'expected { sections: object }' })
        const current = readCompiledMemory(paths)
        const next = { ...current }
        for (const key of ['facts', 'today', 'week', 'longterm']) {
          if (typeof sections[key] === 'string') next[key] = sections[key]
        }
        writeCompiledMemory(paths, next)
        return jsonResponse(200, { memory: readCompiledMemory(paths) })
      },
    }, 'dsh-hana: memory route')

    mount({
      path: '/api/dsh-hana/experience',
      methods: ['PUT'],
      requestBody: 'buffered',
      fetch: async (request) => {
        const body = await readJsonBody(request)
        const categories = body && Array.isArray(body.categories) ? body.categories : null
        if (!categories) return jsonResponse(400, { error: 'expected { categories: [...] }' })
        writeCategories(paths, categories)
        return jsonResponse(200, { experience: readCategories(paths) })
      },
    }, 'dsh-hana: experience route')

    mount({
      path: '/api/dsh-hana/models',
      methods: ['GET'],
      requestBody: 'buffered',
      fetch: async () => {
        const llm = cctx.get('llm')
        if (!llm || typeof llm.listProviders !== 'function') return jsonResponse(200, { providers: [], active: { provider: runtimeConfig.provider, model: runtimeConfig.model } })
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
        return jsonResponse(200, { providers: out, active: { provider: runtimeConfig.provider, model: runtimeConfig.model } })
      },
    }, 'dsh-hana: models route')
  })
}