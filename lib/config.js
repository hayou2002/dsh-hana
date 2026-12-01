/**
 * 插件配置与默认值。
 *
 * 不依赖 @deepseek-ai/schemastery:插件目录解析不到官方包。
 * 配置由 Loader 行的 config 传入 apply(ctx, config);缺省值在这里合并。
 */

export const DEFAULT_CONFIG = Object.freeze({
  /** 记忆总开关。 */
  memoryEnabled: true,
  /**
   * 自动编译(摘要/每日/长期)。默认开启:开启后由 DSH 的 session 事件在每轮
   * 对话结束自动整理;provider/model 未配置时仍不会调用模型,所以默认开启是安全的。
   * 关闭后只保留手动工具与注入。
   */
  autoCompile: true,
  /** 编译用 provider / model。留空则跳过所有需要 LLM 的后台任务。 */
  provider: '',
  model: '',
  /** 会话摘要每多少轮触发一次。 */
  turnsPerSummary: 10,
  /** 轮询间隔(秒)。仅 autoCompile 为真时使用。1 分钟一次,配合事件驱动兜底。 */
  tickIntervalSeconds: 60,
  /** 每日流水保留天数。 */
  dailyWindowDays: 6,
  /** 注入系统提示的记忆段最大字符数。 */
  maxMemoryChars: 8000,
  /** showcard 是否启用(卡片已拆到独立插件 dsh-hana-cards,此项仅为兼容保留)。 */
  showcardEnabled: false,
  /** 卡片 iframe 高度上限(px)。 */
  cardMaxHeight: 900,
  /** 经验库总开关:启用 recall_experience / record_experience 工具并注入经验索引。 */
  experienceEnabled: true,
  /** 经验索引注入系统提示的最大字符数。 */
  experienceMaxChars: 4000,
})

/**
 * 合并用户配置与默认值。
 * @param {unknown} raw Loader 行传入的 config。
 * @returns {typeof DEFAULT_CONFIG}
 */
export function normalizeConfig(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_CONFIG }
  const out = { ...DEFAULT_CONFIG }
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    const value = raw[key]
    if (value === undefined || value === null) continue
    if (typeof DEFAULT_CONFIG[key] === 'number') {
      const n = Number(value)
      if (Number.isFinite(n)) out[key] = n
    } else if (typeof DEFAULT_CONFIG[key] === 'boolean') {
      out[key] = Boolean(value)
    } else {
      out[key] = String(value)
    }
  }
  return out
}
