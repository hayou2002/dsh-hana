/**
 * 记忆编译器:把会话摘要 / 每日流水压缩成四段记忆。
 *
 * 结构对齐 openhanako 的「按天传送带 + assemble」:
 *   summaries  → compileToday → today.md
 *   today.md(昨天) → compileDaily → daily/{date}.md
 *   daily(最近 6 天) → assembleWeekFromDaily → week.md(纯文件,零 LLM)
 *   滚出窗口的 daily → compileLongterm → longterm.md(源文件归档到 daily/archive)
 *   summaries → compileFacts → facts.md
 *   四段 → assemble → memory.md
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { callText } from './llm.js'
import { readCompiledMemory, writeCompiledMemory } from './store.js'

const DAILY_RE = /^(\d{4}-\d{2}-\d{2})\.md$/

function atomicWrite(filePath, text) {
  mkdirSync(join(filePath, '..'), { recursive: true })
  const tmp = filePath + '.tmp-' + process.pid + '-' + Date.now()
  writeFileSync(tmp, text, 'utf-8')
  renameSync(tmp, filePath)
}

function readText(filePath) {
  try { return readFileSync(filePath, 'utf-8') } catch (err) { if (err && err.code === 'ENOENT') return ''; throw err }
}

function clip(text, max) {
  const s = String(text || '')
  return s.length > max ? s.slice(0, max) : s
}

// ── 逻辑日(与 openhanako 一致:凌晨 4 点切日) ──
export const DAY_BOUNDARY_HOUR = 4

export function logicalDateOf(date = new Date(), timeZoneOffsetMinutes = -date.getTimezoneOffset()) {
  const shifted = new Date(date.getTime() + timeZoneOffsetMinutes * 60000)
  if (shifted.getUTCHours() < DAY_BOUNDARY_HOUR) shifted.setUTCDate(shifted.getUTCDate() - 1)
  return shifted.toISOString().slice(0, 10)
}

// ── prompt 构造(纯函数,可单测) ──

export function buildTodayPrompt(summaries) {
  const body = summaries.map((s) => '· ' + clip(s.summary, 800)).join('\n') || '(无)'
  return [
    '把以下今天的会话摘要压缩成「今天」记忆段,简体中文,不超过 450 字。',
    '只写今天发生的关键事情与结论,用短句,不要分点编号,不要解释。',
    '', body,
  ].join('\n')
}

export function buildDailyPrompt(todayMarkdown) {
  return [
    '把下面这份「今天的记忆草稿」蒸馏成两三句话的日记,简体中文,不超过 120 字。',
    '只保留最值得记住的事情,不要分点,不要解释。',
    '', clip(todayMarkdown, 4000) || '(无)',
  ].join('\n')
}

export function buildLongtermPrompt(existingLongterm, foldText) {
  return [
    '把「已有长期记忆」与「新折叠进来的旧日记」合并成一份更新后的长期记忆,简体中文,不超过 600 字。',
    '保留仍然成立的事实,去掉过时内容,按主题自然组织,不要分点编号。',
    '', '【已有长期记忆】', clip(existingLongterm, 4000) || '(无)', '', '【新折叠内容】', clip(foldText, 4000) || '(无)',
  ].join('\n')
}

export function buildFactsPrompt(existingFacts, summaries) {
  const body = summaries.map((s) => '· ' + clip(s.summary, 800)).join('\n') || '(无)'
  return [
    '提炼「重要事实」:只记录用户画像与粗颗粒近况,简体中文。',
    '用户画像=身份、人格特质、审美/兴趣、喜欢或讨厌的事物、长期关系、长期关注方向;近况=最近关注的大主题。',
    '禁止记录工作方式偏好、协作流程、工具偏好、工程规则、文件名/命令/测试/发布等执行细节。',
    '如果一条事实说的是「以后遇到类似任务应该怎么做」,它属于经验库或技能,不要写进记忆事实。',
    '每条一行,以「- 」开头,最多 20 条;只保留确定事实,没有就给空。只输出列表,不要解释。',
    '', '【已有事实】', clip(existingFacts, 3000) || '(无)', '', '【新摘要】', body,
  ].join('\n')
}

// ── 纯文件装配 ──

export function listDailyDates(paths) {
  let names
  try { names = readdirSync(paths.dailyDir) } catch (err) { if (err && err.code === 'ENOENT') return []; throw err }
  return names.filter((n) => DAILY_RE.test(n)).map((n) => n.slice(0, -3)).sort()
}

/**
 * 从 daily/ 装配 week 段:最近 retain 个已结束逻辑日。
 * @returns {string} week 段正文
 */
export function assembleWeekFromDaily(paths, { retain = 6, today, maxChars = 1200 } = {}) {
  const cutoff = today || logicalDateOf()
  const dates = listDailyDates(paths).filter((d) => d < cutoff).sort().reverse().slice(0, retain).sort()
  const blocks = []
  for (const date of dates) {
    const body = readText(join(paths.dailyDir, date + '.md')).trim()
    if (body) blocks.push('### ' + date + '\n\n' + body)
  }
  return clip(blocks.join('\n\n'), maxChars)
}

/** 把滚出窗口的 daily 折叠进 longterm,并把源文件移到 daily/archive(可逆)。 */
export async function rollDailyWindow(paths, { retain = 6, today, existingLongterm, llm, config } = {}) {
  const cutoff = today || logicalDateOf()
  const dates = listDailyDates(paths).filter((d) => d < cutoff).sort()
  const keep = new Set(dates.slice(-retain))
  const expiring = dates.filter((d) => !keep.has(d))
  if (expiring.length === 0) return { folded: 0, longterm: existingLongterm || '' }

  const foldText = expiring.map((d) => '## ' + d + '\n' + readText(join(paths.dailyDir, d + '.md')).trim()).join('\n\n')
  const longterm = await callText(llm, {
    provider: config.provider, model: config.model,
    prompt: buildLongtermPrompt(existingLongterm, foldText), maxTokens: 1600,
  })

  const archiveDir = join(paths.dailyDir, 'archive')
  mkdirSync(archiveDir, { recursive: true })
  for (const d of expiring) {
    try { renameSync(join(paths.dailyDir, d + '.md'), join(archiveDir, d + '.md')) } catch { /* 已归档/丢失忽略 */ }
  }
  return { folded: expiring.length, longterm }
}

// ── 编译入口(带 LLM) ──

export async function compileToday(llm, config, summaries) {
  const text = await callText(llm, { provider: config.provider, model: config.model, prompt: buildTodayPrompt(summaries), maxTokens: 1600 })
  return text.trim()
}

export async function compileDaily(llm, config, todayMarkdown) {
  const text = await callText(llm, { provider: config.provider, model: config.model, prompt: buildDailyPrompt(todayMarkdown), maxTokens: 400 })
  return text.trim()
}

export async function compileFacts(llm, config, existingFacts, summaries) {
  const text = await callText(llm, { provider: config.provider, model: config.model, prompt: buildFactsPrompt(existingFacts, summaries), maxTokens: 1400 })
  return text.trim()
}

/** 重装配 memory.md(week 段来自 daily 纯装配)。 */
export function reassemble(paths, { today, retain } = {}) {
  const current = readCompiledMemory(paths)
  const week = assembleWeekFromDaily(paths, { today, retain })
  const next = { ...current, week }
  writeCompiledMemory(paths, next)
  return next
}

export { readText, atomicWrite, clip }
