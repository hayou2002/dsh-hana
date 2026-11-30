/**
 * 记忆调度器:轮询式(不依赖未知的 turn 事件),config 关闭时完全不启动。
 *
 * 每 tick:
 *   1) 逐会话:新增消息达到 turnsPerSummary 就做滚动摘要
 *   2) 今日记忆:把各会话摘要压成 today.md
 *   3) 跨日:昨日草稿 → daily;滚出窗口的 daily fold 进 longterm;刷新 facts;重装配
 */

import { join } from 'node:path'
import { extractConversationMessages, readSummary, writeSummary, listSummaries, rollingSummary } from './summary.js'
import {
  compileToday, compileDaily, compileFacts, rollDailyWindow, reassemble, logicalDateOf, atomicWrite,
} from './compile.js'
import { readCompiledMemory, writeCompiledMemory } from './store.js'

/**
 * 创建一个可手动驱动 tick 的调度器(便于单测)。
 * @param {any} c 已注入 agents / llm 的 scoped ctx
 * @param {ReturnType<import('../config.js').normalizeConfig>} config
 * @param {ReturnType<import('./paths.js').memoryPaths>} paths
 */
export function createMemoryTicker(c, config, paths) {
  let running = false
  let lastDailyDate = null

  async function tick() {
    if (!config.memoryEnabled || !config.autoCompile || !config.provider || !config.model) return { skipped: true }
    if (running) return { skipped: true }
    running = true
    const result = { summarized: 0, todayCompiled: false, rolledDay: null }
    try {
      const agents = c.get('agents')
      const llm = c.get('llm')
      const today = logicalDateOf()

      const agentList = agents && agents.list ? agents.list() : []
      for (const agent of agentList) {
        const header = agent && agent.session && agent.session.header
        const sessionId = header && header.id
        if (!sessionId) continue
        const messages = extractConversationMessages(agent.session.eventsSnapshot || [])
        if (!messages.length) continue
        const prev = readSummary(paths, sessionId)
        const cursor = prev ? prev.cursorSeq : 0
        const fresh = messages.filter((m) => m.seq > cursor)
        if (fresh.length < config.turnsPerSummary) continue
        const summary = await rollingSummary(llm, config, prev ? prev.summary : '', fresh)
        if (!summary) continue
        writeSummary(paths, sessionId, summary, Math.max.apply(null, fresh.map((m) => m.seq)))
        result.summarized += 1
      }

      const summaries = listSummaries(paths)
      if (summaries.length) {
        const todayText = await compileToday(llm, config, summaries)
        if (todayText) {
          const cur = readCompiledMemory(paths)
          writeCompiledMemory(paths, { ...cur, today: todayText })
          result.todayCompiled = true
        }
      }

      if (lastDailyDate && lastDailyDate !== today) {
        result.rolledDay = lastDailyDate
        const cur = readCompiledMemory(paths)
        if (cur.today) {
          const daily = await compileDaily(llm, config, cur.today)
          if (daily) atomicWrite(join(paths.dailyDir, lastDailyDate + '.md'), daily + '\n')
        }
        const rolled = await rollDailyWindow(paths, {
          retain: config.dailyWindowDays, today, existingLongterm: cur.longterm, llm, config,
        })
        if (rolled && rolled.longterm) {
          writeCompiledMemory(paths, { ...readCompiledMemory(paths), longterm: rolled.longterm })
        }
        const facts = await compileFacts(llm, config, readCompiledMemory(paths).facts, summaries)
        if (facts) writeCompiledMemory(paths, { ...readCompiledMemory(paths), facts })
        reassemble(paths, { today, retain: config.dailyWindowDays })
        writeCompiledMemory(paths, { ...readCompiledMemory(paths), today: '' })
      }
      lastDailyDate = today
    } catch (err) {
      result.error = err && err.message ? err.message : String(err)
      try { c.logger && c.logger.warn && c.logger.warn('dsh-hana ticker: ' + result.error) } catch { /* ignore */ }
    } finally {
      running = false
    }
    return result
  }

  return {
    tick,
    getLastDailyDate: () => lastDailyDate,
    setLastDailyDate: (d) => { lastDailyDate = d },
  }
}

/**
 * 启动轮询调度,返回停止函数。
 */
export function startMemoryTicker(c, config, paths) {
  const engine = createMemoryTicker(c, config, paths)
  const intervalMs = Math.max(60000, (config.tickIntervalSeconds || 300) * 1000)
  const startTimer = setTimeout(() => { engine.tick() }, 15000)
  if (startTimer.unref) startTimer.unref()
  const timer = setInterval(() => { engine.tick() }, intervalMs)
  if (timer.unref) timer.unref()
  return () => {
    clearTimeout(startTimer)
    clearInterval(timer)
  }
}