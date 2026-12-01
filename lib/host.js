/**
 * Host 半边装配:工具注册 + 系统提示注入。
 *
 * 架构约束(对齐 DSH 原生,不采用 Electron 托管):
 *   - 全部通过 ctx.inject 等待服务就绪;绝不在插件外自行托管进程
 *   - 记忆的自动运行由 DSH 的 session 事件(ctx.on)驱动,LLM 仅在显式
 *     provider/model 且开启 autoCompile 时才被调用,不写探测文件、不做网络请求
 *   - 定时器优先用 ctx.setInterval/ctx.setTimeout,随插件 fiber 自动销毁
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeConfig } from './config.js'
import { memoryPaths, resolveHanaRoot } from './memory/paths.js'
import { createMemoryTools } from './memory/tools.js'
import { createExperienceTools } from './memory/experience-tools.js'
import { buildMemoryPromptText, buildExperiencePromptText } from './memory/prompt.js'
import { readMemoryMarkdown, readPinnedMarkdown } from './memory/store.js'
import { readCategories } from './memory/experience.js'
import { startMemoryTicker } from './memory/ticker.js'
import { loadUserConfig } from './memory/config-store.js'
import { migrateLegacyLayout } from './memory/migrate.js'
import { registerSettingsRoutes } from './routes.js'
import { registerCleanupRoutes } from './cleanup/routes.js'

/** 注入记忆段的系统提示序号(尾部)。 */
const MEMORY_SECTION_ORDER = 900

/** 把调度器启动结果落到文件,便于重启后无授权地自检。 */
function writeTickerStatus(paths, patch) {
  try {
    mkdirSync(paths.root, { recursive: true })
    writeFileSync(join(paths.root, 'ticker-status.json'), JSON.stringify({ updatedAt: new Date().toISOString(), ...patch }, null, 2) + '\n', 'utf-8')
  } catch { /* 诊断写入失败不影响运行 */ }
}

export function registerHost(ctx, rawConfig) {
  // 运行期配置:用户 config.json 覆盖默认值;tick 与设置路由共享同一对象
  const paths = memoryPaths(resolveHanaRoot())
  migrateLegacyLayout(paths)
  const rowConfig = rawConfig && typeof rawConfig === 'object' ? rawConfig : {}
  const config = normalizeConfig({ ...loadUserConfig(paths.root), ...rowConfig })

  if (config.memoryEnabled) {
    ctx.inject(['tools'], (c) => {
      c.effect(() => {
        const disposers = createMemoryTools(paths).map((tool) => c.tools.register(tool))
        return () => {
          for (const dispose of disposers) {
            try { dispose() } catch { /* 单个注销失败不影响其它 */ }
          }
        }
      }, 'dsh-hana: memory tools')
    })

    ctx.inject(['systemPrompt'], (c) => {
      c.effect(
        () =>
          c.systemPrompt.section({
            name: 'dsh-hana-memory',
            order: MEMORY_SECTION_ORDER,
            interpolate: false,
            text: () => {
              try {
                return buildMemoryPromptText({
                  pinned: readPinnedMarkdown(paths),
                  memory: readMemoryMarkdown(paths),
                  maxChars: config.maxMemoryChars,
                })
              } catch {
                return ''
              }
            },
          }),
        'dsh-hana: memory prompt',
      )
    })
  }

  // 经验库:recall_experience / record_experience 工具 + 索引注入系统提示。
  // 这是 Hana 的「自主整理经验」机制——由模型在对话里主动 recall/record,而非用户命令。
  if (config.experienceEnabled) {
    ctx.inject(['tools'], (c) => {
      c.effect(() => {
        const disposers = createExperienceTools(paths).map((tool) => c.tools.register(tool))
        return () => {
          for (const dispose of disposers) {
            try { dispose() } catch { /* 单个注销失败不影响其它 */ }
          }
        }
      }, 'dsh-hana: experience tools')
    })

    ctx.inject(['systemPrompt'], (c) => {
      c.effect(
        () =>
          c.systemPrompt.section({
            name: 'dsh-hana-experience',
            order: MEMORY_SECTION_ORDER + 1,
            interpolate: false,
            text: () => {
              try {
                return buildExperiencePromptText({
                  categories: readCategories(paths),
                  maxChars: config.experienceMaxChars,
                })
              } catch {
                return ''
              }
            },
          }),
        'dsh-hana: experience prompt',
      )
    })
  }

  // 调度器实例句柄:供设置面板的“立即整理”按钮调用。events/timer 由 ctx.effect
  // 托管,随插件卸载自动清理。
  const tickerRef = { engine: null, resolved: false, error: null }

  // 设置面板路由(始终注册,不受开关影响)
  registerSettingsRoutes(ctx, paths, config, tickerRef)

  // 「存储与清理」设置分区路由(始终注册)
  registerCleanupRoutes(ctx, paths)

  // 记忆调度器:事件驱动(session/event → turn/end)为主,ctx 定时器兜底。
  // tick 内部按 config 门控(memoryEnabled/autoCompile/provider/model 缺一即跳过),
  // 设置面板里开关能即时生效,无需重启。
  //
  // 注入 agents + timer。timer 是 cordis 的定时器服务(cordis-plugin-timer),插件沙箱里
  // 原始 setTimeout/setInterval 不生效,必须用注入后的 ctx 定时器;llm 不进注入依赖
  // (运行时 c.get('llm') 兜底),避免注入永不 resolve。
  // 双保险:除注入外,暴露 ensure(),设置面板加载 /state 时若发现引擎为空会再补启一次。
  const startTicker = (c) => {
    if (tickerRef.engine) return
    try {
      const dispose = startMemoryTicker(c, config, paths)
      tickerRef._dispose = dispose
      tickerRef.engine = dispose.engine
      tickerRef.error = null
      writeTickerStatus(paths, { resolved: true, ready: true, error: null, startedAt: new Date().toISOString() })
    } catch (err) {
      tickerRef.error = err && err.message ? err.message : String(err)
      writeTickerStatus(paths, { resolved: true, ready: false, error: tickerRef.error, startedAt: null })
    }
  }
  tickerRef.ensure = (c) => { try { startTicker(c) } catch { /* ignore */ } }

  ctx.inject(['agents', 'timer'], (c) => {
    tickerRef.resolved = true
    c.effect(() => {
      startTicker(c)
      return () => {
        const dispose = tickerRef._dispose
        tickerRef.engine = null
        tickerRef._dispose = null
        writeTickerStatus(paths, { resolved: true, ready: false, error: null, startedAt: null })
        try { if (dispose) dispose() } catch { /* ignore */ }
      }
    }, 'dsh-hana: memory ticker')
  })


}
