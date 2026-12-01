/**
 * 会话滚动摘要。
 *
 * 每个 session 一份 JSON:summaries/{sessionId}.json
 * 结构:{ sessionId, summary, cursorSeq, updatedAt }
 * 摘要格式与 openhanako 一致:两段「重要事实 / 事情经过」,覆盖式更新。
 */

import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const MAX_SUMMARY_CHARS = 600

function atomicWrite(filePath, text) {
  mkdirSync(join(filePath, '..'), { recursive: true })
  const tmp = filePath + '.tmp-' + process.pid + '-' + Date.now()
  writeFileSync(tmp, text, 'utf-8')
  renameSync(tmp, filePath)
}

export function summaryPath(paths, sessionId) {
  return join(paths.summariesDir, sessionId + '.json')
}

export function readSummary(paths, sessionId) {
  try {
    const data = JSON.parse(readFileSync(summaryPath(paths, sessionId), 'utf-8'))
    if (!data || typeof data !== 'object') return null
    return {
      sessionId,
      summary: typeof data.summary === 'string' ? data.summary : '',
      cursorSeq: Number.isFinite(data.cursorSeq) ? data.cursorSeq : 0,
      updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
    }
  } catch (err) {
    if (err && err.code === 'ENOENT') return null
    if (err instanceof SyntaxError) return null
    throw err
  }
}

export function writeSummary(paths, sessionId, summary, cursorSeq) {
  const record = { sessionId, summary: String(summary || '').slice(0, MAX_SUMMARY_CHARS), cursorSeq: Number(cursorSeq) || 0, updatedAt: new Date().toISOString() }
  atomicWrite(summaryPath(paths, sessionId), JSON.stringify(record, null, 2) + '\n')
  return record
}

export function listSummaries(paths) {
  let names
  try { names = readdirSync(paths.summariesDir) } catch (err) { if (err && err.code === 'ENOENT') return []; throw err }
  const out = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    const record = readSummary(paths, name.slice(0, -5))
    if (record) out.push(record)
  }
  return out
}

/** 把会话事件里的 user/assistant 消息抽成纯文本行。 */
export function extractConversationMessages(events) {
  const out = []
  for (const event of events || []) {
    if (!event || typeof event !== 'object') continue
    const type = event.type
    if (type !== 'user/message' && type !== 'assistant/message') continue
    // DSH 事件形状(见 @deepseek-ai/dsh-session types):
    //   'user/message'      data 就是 UserMessage 本身 { role, content, ... }
    //   'assistant/message' data = { turn, step, message: AssistantMessage, ... }
    // 旧实现统一读 data.message,会丢掉全部 user 消息。这里同时兼容两种形状,
    // 也兼容测试里历史的 { message: ... } 写法。
    let message = event.data && event.data.message
    if (!message && event.data && event.data.role && Array.isArray(event.data.content)) {
      message = event.data
    }
    if (!message || !Array.isArray(message.content)) continue
    const role = type === 'assistant/message' || message.role === 'assistant' ? 'assistant' : 'user'
    const text = message.content
      .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('\n')
      .trim()
    if (!text) continue
    out.push({ role, text, seq: Number(event.seq) || 0, time: Number(event.time) || null })
  }
  return out
}

export function buildRollingSummaryPrompt(existingSummary, messages) {
  const transcript = messages
    .map((m) => (m.role === 'assistant' ? '助手:' : '用户:') + m.text.slice(0, 1200))
    .join('\n')
    .slice(-8000)
  return [
    '你是记忆整理器。请把「已有摘要」与「新对话」合并成一份更新后的会话摘要。',
    '输出固定两段,全部用简体中文,总长不超过 400 字:',
    '## 重要事实',
    '(关于用户、项目、决定、偏好等值得长期记住的事实,每条一行;没有就写"无")',
    '## 事情经过',
    '(新发生的事,两三句话;没有就写"无")',
    '',
    '【已有摘要】',
    existingSummary || '(无)',
    '',
    '【新对话】',
    transcript || '(无)',
    '',
    '只输出这两段,不要任何额外解释。',
  ].join('\n')
}

/** 调 LLM 生成新摘要;失败返回 null。 */
export async function rollingSummary(llm, config, existingSummary, messages) {
  const { callText } = await import('./llm.js')
  const text = await callText(llm, {
    provider: config.provider,
    model: config.model,
    prompt: buildRollingSummaryPrompt(existingSummary, messages),
    maxTokens: 1600,
  })
  return String(text || '').slice(0, MAX_SUMMARY_CHARS)
}

export { MAX_SUMMARY_CHARS }
