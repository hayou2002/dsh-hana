/**
 * dsh-hana — host half.
 *
 * M0 阶段:只做能力探针。把宿主实际提供的服务、可解析的官方包、Loader 行配置
 * 写进 %DSH_HOME%/hana/diag.json,供后续记忆/卡片实现按真实契约落地。
 *
 * 硬约束(见 wf-dsh-plugin):
 *   - 平铺导出 apply / inject / name,不要 export default
 *   - 凡读 ctx.<service> 必须先写进 inject;可选依赖用 ctx.get()
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'dsh-hana'
export const inject = []

const PROBE_SERVICES = [
  'tools', 'systemPrompt', 'llm', 'webServer', 'connection', 'agents',
  'settings', 'sessionPersistence', 'commands', 'skills', 'storage',
  'filesystem', 'jobs', 'configForms', 'approval', 'sessionTitle',
]

const PROBE_MODULES = [
  '@deepseek-ai/dsh-tools',
  '@deepseek-ai/dsh-llm',
  '@deepseek-ai/dsh-system-prompt',
  '@deepseek-ai/dsh-session',
  '@deepseek-ai/schemastery',
  '@deepseek-ai/cordis',
]

function resolveHome() {
  return process.env.DSH_HOME || join(homedir(), '.dsh')
}

function diagPath() {
  return join(resolveHome(), 'hana', 'diag.json')
}

function safeCall(fn, fallback) {
  try { return fn() } catch (err) { return fallback === undefined ? ('ERR: ' + err.message) : fallback }
}

function describeService(ctx, svc) {
  const value = safeCall(() => ctx.get(svc), null)
  if (value === null || value === undefined) return null
  const methods = []
  try {
    const seen = new Set()
    for (let p = Object.getPrototypeOf(value); p && p !== Object.prototype && seen.size < 40; p = Object.getPrototypeOf(p)) {
      for (const key of Object.getOwnPropertyNames(p)) {
        if (key === 'constructor' || seen.has(key)) continue
        seen.add(key)
        if (typeof value[key] === 'function') methods.push(key)
      }
    }
  } catch {}
  return {
    type: typeof value,
    methods: methods.sort(),
    ownKeys: safeCall(() => Object.keys(value), []),
  }
}

export function apply(ctx, config) {
  const dir = join(resolveHome(), 'hana')
  safeCall(() => mkdirSync(dir, { recursive: true }))

  const report = {
    at: new Date().toISOString(),
    name,
    config: config === undefined ? null : config,
    node: process.version,
    dshHome: resolveHome(),
    ctxOwnKeys: safeCall(() => Object.keys(ctx), []),
    ctxProtoKeys: safeCall(() => Object.getOwnPropertyNames(Object.getPrototypeOf(ctx)), []),
    has: {
      inject: typeof safeCall(() => ctx.inject, null),
      on: typeof safeCall(() => ctx.on, null),
      effect: typeof safeCall(() => ctx.effect, null),
      logger: typeof safeCall(() => ctx.logger, null),
      get: typeof safeCall(() => ctx.get, null),
    },
    services: {},
    modules: {},
  }

  for (const svc of PROBE_SERVICES) {
    const d = describeService(ctx, svc)
    if (d) report.services[svc] = d
  }

  safeCall(() => writeFileSync(diagPath(), JSON.stringify(report, null, 2)))

  // 官方包可解析性用异步探测补偿(不阻塞 apply)
  ;(async () => {
    for (const spec of PROBE_MODULES) {
      try {
        const mod = await import(spec)
        report.modules[spec] = { ok: true, exports: Object.keys(mod).slice(0, 40) }
      } catch (err) {
        report.modules[spec] = { ok: false, error: String(err && err.message || err) }
      }
    }
    safeCall(() => writeFileSync(diagPath(), JSON.stringify(report, null, 2)))
  })().catch(() => {})

  safeCall(() => ctx.logger?.info?.('dsh-hana: host half loaded; diag -> ' + diagPath()))
}
