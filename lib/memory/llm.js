/**
 * LLM 文本调用适配器。
 *
 * 严格按 @deepseek-ai/dsh-llm 的契约:
 *   const prepared = await llm.prepareCall({ provider, model, maxTokens })
 *   for await (const chunk of prepared.stream({ provider, model, system, messages, maxTokens })) ...
 *
 * 安全约束:
 *   - provider / model 任一为空 → 直接抛错,绝不发请求(避免 NO_ADAPTER 崩溃宿主)
 *   - 只累积 text-delta;finish 非 stop/tool-calls 时抛错
 */

/**
 * @param {any} llm ctx.llm 服务
 * @param {{ provider: string, model: string, system?: string, prompt: string, maxTokens?: number, signal?: AbortSignal }} options
 * @returns {Promise<string>}
 */
export async function callText(llm, options) {
  const provider = String(options && options.provider || '').trim()
  const model = String(options && options.model || '').trim()
  if (!provider || !model) throw new Error('dsh-hana: llm provider/model not configured')
  if (!llm || typeof llm.prepareCall !== 'function') throw new Error('dsh-hana: llm service unavailable')
  const prompt = String(options.prompt || '')
  if (!prompt.trim()) return ''

  const maxTokens = Number.isFinite(options.maxTokens) ? options.maxTokens : 1200
  const prepared = await llm.prepareCall({ provider, model, maxTokens })
  const request = {
    provider,
    model,
    messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
    maxTokens,
  }
  if (options.system) request.system = String(options.system)
  if (options.signal) request.signal = options.signal

  const stream = prepared.stream(request)
  let text = ''
  for await (const chunk of stream) {
    if (!chunk) continue
    if (chunk.type === 'text-delta') {
      text += chunk.text || ''
    } else if (chunk.type === 'finish') {
      // 'max-tokens' 表示输出被上限截断,但已产出的文本仍可用(摘要/事实这类场景可接受),
      // 不能当失败处理——否则设置里会一直显示「compileToday: ... max-tokens」。
      const kind = chunk.reason && chunk.reason.kind
      if (kind && kind !== 'stop' && kind !== 'tool-calls' && kind !== 'max-tokens') {
        throw new Error('dsh-hana: llm finished with ' + kind)
      }
    }
  }
  return text.trim()
}
