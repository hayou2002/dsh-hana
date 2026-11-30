/**
 * Host 半边装配:工具注册 + 系统提示注入。
 *
 * 安全边界:
 *   - 不发起任何 LLM 调用(自动编译留待 M2 后期并需显式 provider/model)
 *   - 不写探测文件、不做网络请求
 *   - 全部通过 ctx.inject 等待服务就绪
 */

import { normalizeConfig } from './config.js'
import { memoryPaths, resolveHanaRoot } from './memory/paths.js'
import { createMemoryTools } from './memory/tools.js'
import { buildMemoryPromptText } from './memory/prompt.js'
import { readMemoryMarkdown, readPinnedMarkdown } from './memory/store.js'
import { createShowCardTool } from './showcard/tool.js'
import { createCardGuideTool } from './showcard/guide.js'
import { startMemoryTicker } from './memory/ticker.js'
import { loadUserConfig } from './memory/config-store.js'
import { migrateLegacyLayout } from './memory/migrate.js'
import { registerSettingsRoutes } from './routes.js'

/** 注入记忆段的系统提示序号(尾部)。 */
const MEMORY_SECTION_ORDER = 900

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

  // 设置面板路由(始终注册,不受开关影响)
  registerSettingsRoutes(ctx, paths, config)

  // 调度器常驻启动;tick 内部按 config 门控(memoryEnabled/autoCompile/provider/model 缺一即跳过),
  // 这样在设置面板里开关能即时生效,无需重启。
  ctx.inject(['agents', 'llm'], (c) => {
    c.effect(() => startMemoryTicker(c, config, paths), 'dsh-hana: memory ticker')
  })

  if (config.showcardEnabled) {
    ctx.inject(['tools'], (c) => {
      c.effect(() => {
        const disposers = [
          c.tools.register(createShowCardTool(paths)),
          c.tools.register(createCardGuideTool()),
        ]
        return () => {
          for (const dispose of disposers) {
            try { dispose() } catch { /* ignore */ }
          }
        }
      }, 'dsh-hana: showcard tools')
    })
  }
}