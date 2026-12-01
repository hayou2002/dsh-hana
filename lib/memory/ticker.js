/**
 * 记忆调度器(事件驱动 + 定时兜底)。
 *
 * 对照 openhanako 的 memory-ticker 的触发语义改写:
 *   1) 每轮对话结束(turn/end)按会话计数,达到 turnsPerSummary 就做滚动摘要
 *   2) 会话结束(session/disposed)做一次 final 摘要
 *   3) 滚动摘要产生新内容后增量刷新「今天」段(不再每 tick 全量重编)
 *   4) 跨日(逻辑日变化)执行每日任务:compileDaily(昨天最终草稿) → rollDailyWindow
 *      → compileFacts → 重装 week → 清空 today 交给新一天
 *   5) 启动补偿 + 定时兜底,覆盖事件丢失 / 进程重启 / 跨日
 *
 * 与旧实现的三个关键修复:
 *   - 旧实现读 agent.session.eventsSnapshot(TS private 懒缓存字段),其值取决于是否
 *     已有代码先调用过 snapshotEvents(),并不可靠。改用公开的 session.snapshotEvents()。
 *   - 旧实现每个 tick 都无条件 compileToday(只要存在任何摘要),即使没有新消息也
 *     每 5 分钟调一次 LLM。现在只在「有新摘要 / 日期切换 / 手动」时才编译。
 *   - 旧实现的跨日分支先 compileToday 再 compileDaily,把「新一天」的内容写进了
 *     「昨天」的日记;且 lastDailyDate 只存内存,重启后跨日永远不触发。现在
 *     compileDaily 先于 compileToday,且每日进度持久化到 state/daily-state.json。
 */

import { join } from 'node:path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extractConversationMessages, readSummary, writeSummary, listSummaries, rollingSummary } from './summary.js'
import {
  compileToday, compileDaily, compileFacts, rollDailyWindow, reassemble,
  logicalDateOf, atomicWrite,
} from './compile.js'
import { readCompiledMemory, writeCompiledMemory } from './store.js'

const STATE_FILE = 'daily-state.json'
const STATE_SCHEMA = 1

/** 逻辑日字符串前后位移(以中午为锚点,避免时区/夏令时边界)。 */
export function shiftLogicalDate(dateStr, deltaDays) {
  const d = new Date(dateStr + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + deltaDays)
  return d.toISOString().slice(0, 10)
}

/**
 * 读会话事件。优先公开 API snapshotEvents();退回旧/测试对象的 eventsSnapshot。
 * 旧实现只读 eventsSnapshot,而它是 TS private 懒缓存字段,值不稳定。
 */
export function readSessionEvents(session) {
  if (!session) return []
  try {
    if (typeof session.snapshotEvents === 'function') {
      const evs = session.snapshotEvents()
      if (Array.isArray(evs)) return evs
    }
  } catch { /* 落到兜底 */ }
  const cached = session.eventsSnapshot
  return Array.isArray(cached) ? cached : []
}

/** 是否纳入记忆流水:跳过 subagent 内部会话,避免污染长期记忆。 */
export function isMemoryEligible(session) {
  const origin = session && session.header && session.header.origin
  return origin !== 'subagent'
}

/** 取得会话稳定 id(公开 id 优先,兼容 header.id)。 */
export function sessionIdOf(session) {
  if (!session) return ''
  if (typeof session.id === 'string' && session.id) return session.id
  const header = session.header
  if (header && typeof header.id === 'string' && header.id) return header.id
  return ''
}

/** 每日进度持久化:跨日与重启续跑依赖它。 */
function createDailyStateStore(paths) {
  const file = join(paths.stateDir, STATE_FILE)
  function read() {
    try {
      const raw = JSON.parse(readFileSync(file, 'utf-8'))
      if (!raw || typeof raw !== 'object' || raw.schemaVersion !== STATE_SCHEMA) return null
      return {
        logicalDate: typeof raw.logicalDate === 'string' ? raw.logicalDate : '',
        lastDailyJobDate: typeof raw.lastDailyJobDate === 'string' ? raw.lastDailyJobDate : '',
        completedSteps: raw.completedSteps && typeof raw.completedSteps === 'object' && !Array.isArray(raw.completedSteps)
          ? raw.completedSteps : {},
      }
    } catch (err) {
      if (err && err.code === 'ENOENT') return null
      if (err instanceof SyntaxError) return null
      throw err
    }
  }
  function write(state) {
    mkdirSync(paths.stateDir, { recursive: true })
    atomicWrite(file, JSON.stringify({ schemaVersion: STATE_SCHEMA, updatedAt: new Date().toISOString(), ...state }, null, 2) + '\n')
  }
  return { read, write }
}

/**
 * 创建调度器(可手动驱动 tick,便于单测)。
 * @param {any} c 已注入 agents / llm 的 scoped ctx(也可用 mock:{ get })
 * @param {ReturnType<import('../config.js').normalizeConfig>} config
 * @param {ReturnType<import('./paths.js').memoryPaths>} paths
 */
export function createMemoryTicker(c, config, paths) {
  const dailyState = createDailyStateStore(paths)
  let running = false
  let dirty = false                 // 有新摘要,待刷新 today
  let todayCompiledFor = ''         // 已为哪个逻辑日 compileToday
  const turnCounts = new Map()
  const summarizing = new Set()
  let lastDailyDate = (dailyState.read() || {}).lastDailyJobDate || null

  const health = { lastSuccessAt: null, lastErrorAt: null, lastError: null, failStreak: 0 }

  function enabled() {
    return Boolean(config.memoryEnabled && config.autoCompile && config.provider && config.model)
  }
  function getLlm() {
    // 直接取不到时,退回到任一活跃 agent 的 scoped ctx 取 llm(不同宿主 llm 服务作用域不同)。
    try { const direct = c.get('llm'); if (direct) return direct } catch { /* ignore */ }
    try {
      const agents = c.get('agents')
      const first = agents && typeof agents.list === 'function' ? (agents.list() || [])[0] : null
      const scopedLlm = first && first.ctx && typeof first.ctx.get === 'function' ? first.ctx.get('llm') : null
      if (scopedLlm) return scopedLlm
    } catch { /* ignore */ }
    return undefined
  }
  function sessionsList() {
    // 优先用最底层的 sessions 服务(直接返回 Session[]);
    // 拿不到时退回 agents 服务(Agent[] 上带 .session)。两条路径都覆盖,避免宿主差异导致空转。
    try {
      const sessions = c.get('sessions')
      if (sessions && typeof sessions.list === 'function') {
        const list = sessions.list()
        if (Array.isArray(list) && list.length) return list
      }
    } catch { /* ignore */ }
    try {
      const agents = c.get('agents')
      if (agents && typeof agents.list === 'function') {
        return (agents.list() || []).map((a) => (a && a.session) || null).filter(Boolean)
      }
    } catch { /* ignore */ }
    return []
  }
  function logWarn(msg) { try { if (c.logger && c.logger.warn) c.logger.warn('dsh-hana ticker: ' + msg) } catch { /* ignore */ } }
  function noteSuccess() {
    health.lastSuccessAt = new Date().toISOString()
    health.lastErrorAt = null
    health.lastError = null
    health.failStreak = 0
  }
  function noteError(label, err) {
    const msg = label + ': ' + (err && err.message ? err.message : String(err))
    health.lastError = msg
    health.lastErrorAt = new Date().toISOString()
    health.failStreak += 1
    // 相同根因连续失败只刷前 3 次,避免每轮都打日志
    if (health.failStreak <= 3) logWarn(msg)
  }

  /** 对一个会话做滚动摘要;达到阈值才调用 LLM。 */
  async function summarizeSession(session, { trigger = 'threshold', threshold = config.turnsPerSummary } = {}) {
    const sessionId = sessionIdOf(session)
    if (!sessionId) return { ok: false, skipped: true, reason: 'no_session_id' }
    if (!isMemoryEligible(session)) return { ok: false, skipped: true, reason: 'ineligible' }
    if (summarizing.has(sessionId)) return { ok: false, skipped: true, reason: 'in_progress' }
    const messages = extractConversationMessages(readSessionEvents(session))
    if (!messages.length) return { ok: false, skipped: true, reason: 'empty' }
    const prev = readSummary(paths, sessionId)
    const cursor = prev ? prev.cursorSeq : 0
    const fresh = messages.filter((m) => m.seq > cursor)
    const minFresh = (trigger === 'session_end' || trigger === 'manual') ? 1 : Math.max(1, Number(threshold) || 1)
    if (fresh.length < minFresh) return { ok: false, skipped: true, reason: 'below_threshold', fresh: fresh.length }
    summarizing.add(sessionId)
    try {
      const summary = await rollingSummary(getLlm(), config, prev ? prev.summary : '', fresh)
      if (!summary) return { ok: false, skipped: true, reason: 'empty_summary' }
      writeSummary(paths, sessionId, summary, Math.max.apply(null, fresh.map((m) => m.seq)))
      dirty = true
      noteSuccess()
      return { ok: true, summarized: 1, fresh: fresh.length }
    } catch (err) {
      noteError('rolling summary', err)
      return { ok: false, error: err }
    } finally {
      summarizing.delete(sessionId)
    }
  }

  /** 有新摘要 / 强制时刷新「今天」段。 */
  async function compileTodayIfDirty({ force = false } = {}) {
    if (!enabled()) return { skipped: true }
    const today = logicalDateOf()
    if (!force && !dirty) return { skipped: true, reason: 'clean' }
    const summaries = listSummaries(paths)
    if (!summaries.length) { dirty = false; return { skipped: true, reason: 'no_summaries' } }
    try {
      const todayText = await compileToday(getLlm(), config, summaries)
      if (todayText) {
        const cur = readCompiledMemory(paths)
        writeCompiledMemory(paths, { ...cur, today: todayText })
      }
      dirty = false
      todayCompiledFor = today
      noteSuccess()
      return { compiled: true }
    } catch (err) {
      noteError('compileToday', err)
      return { ok: false, error: err }
    }
  }

  /** 跨日 / 重启后的每日流水,按步骤断点续跑。 */
  async function runDailyJob({ force = false } = {}) {
    if (!enabled()) return { skipped: true }
    const today = logicalDateOf()
    let state = dailyState.read()
    if (!state) {
      // 首次运行:建立基线,不做跨日编译(避免把当前草稿误标成“昨天”)
      lastDailyDate = today
      dailyState.write({ logicalDate: today, lastDailyJobDate: today, completedSteps: {} })
      return { skipped: true, reason: 'baseline', date: today }
    }
    const last = state.lastDailyJobDate || lastDailyDate || ''
    if (!force && last === today) return { skipped: true, reason: 'already_done', date: today }
    if (!force && last && last >= today) { lastDailyDate = last; return { skipped: true, reason: 'not_due' } }

    const sameContext = state.logicalDate === today
    const completed = sameContext ? { ...(state.completedSteps || {}) } : {}
    const persist = () => dailyState.write({ logicalDate: today, lastDailyJobDate: last, completedSteps: completed })
    const res = { date: today, steps: [], skipped: false }
    try {
      // Step 0: compileDaily 必须先于任何 compileToday —— 读的是尚未被新一天重置的 today 草稿
      if (!completed.compileDaily) {
        const draft = readCompiledMemory(paths).today
        const yesterday = shiftLogicalDate(today, -1)
        const target = join(paths.dailyDir, yesterday + '.md')
        if (draft && draft.trim() && !existsSync(target)) {
          const daily = await compileDaily(getLlm(), config, draft)
          if (daily) atomicWrite(target, daily + '\n')
        }
        completed.compileDaily = true
        persist()
        res.steps.push('compileDaily')
      }
      // Step 1: 滚出窗口的 daily 折叠进 longterm
      if (!completed.rollDailyWindow) {
        const cur = readCompiledMemory(paths)
        const rolled = await rollDailyWindow(paths, {
          retain: config.dailyWindowDays, today, existingLongterm: cur.longterm, llm: getLlm(), config,
        })
        if (rolled && rolled.longterm) writeCompiledMemory(paths, { ...readCompiledMemory(paths), longterm: rolled.longterm })
        completed.rollDailyWindow = true
        persist()
        res.steps.push('rollDailyWindow')
      }
      // Step 2: 事实提炼
      if (!completed.compileFacts) {
        const summaries = listSummaries(paths)
        const facts = await compileFacts(getLlm(), config, readCompiledMemory(paths).facts, summaries)
        if (facts) writeCompiledMemory(paths, { ...readCompiledMemory(paths), facts })
        completed.compileFacts = true
        persist()
        res.steps.push('compileFacts')
      }
      // Step 3: 重装 week(纯文件)+ 清空 today,交给新一天重建
      reassemble(paths, { today, retain: config.dailyWindowDays })
      writeCompiledMemory(paths, { ...readCompiledMemory(paths), today: '' })
      dirty = false
      todayCompiledFor = ''
      res.steps.push('assemble')
      lastDailyDate = today
      dailyState.write({ logicalDate: today, lastDailyJobDate: today, completedSteps: {} })
      noteSuccess()
      res.completed = true
      return res
    } catch (err) {
      noteError('daily job', err)
      res.error = err && err.message ? err.message : String(err)
      return res
    }
  }

  /** 手动/定时全量 tick:每日任务 → 各会话摘要 → 刷新 today。 */
  async function tick(options = {}) {
    if (!enabled()) return { skipped: true }
    if (running) return { skipped: true, reason: 'busy' }
    running = true
    const result = { summarized: 0, todayCompiled: false, daily: null }
    try {
      result.daily = await runDailyJob({ force: options.force === true })
      for (const session of sessionsList()) {
        const out = await summarizeSession(session, { trigger: 'threshold' })
        if (out && out.ok) result.summarized += 1
      }
      const ct = await compileTodayIfDirty({ force: options.force === true })
      if (ct && ct.compiled) result.todayCompiled = true
    } catch (err) {
      noteError('tick', err)
      result.error = err && err.message ? err.message : String(err)
    } finally {
      running = false
    }
    return result
  }

  /** 启动补偿:对活跃会话里未摘要的新消息补跑一次(阈值放宽到 1)。 */
  async function recover() {
    if (!enabled()) return { skipped: true }
    if (running) return { skipped: true, reason: 'busy' }
    running = true
    let recovered = 0
    try {
      // 重启后先补做跨日(用昨天仍留在 today.md 的草稿),再摘要/compileToday,
      // 否则 compileToday 会先覆盖掉昨天的草稿。
      await runDailyJob()
      for (const session of sessionsList()) {
        if (!session) continue
        const sessionId = sessionIdOf(session)
        if (!sessionId) continue
        const prev = readSummary(paths, sessionId)
        const cursor = prev ? prev.cursorSeq : 0
        const messages = extractConversationMessages(readSessionEvents(session))
        if (!messages.some((m) => m.seq > cursor)) continue
        const out = await summarizeSession(session, { trigger: 'session_end' })
        if (out && out.ok) recovered += 1
      }
      if (recovered > 0) await compileTodayIfDirty()
    } catch (err) {
      noteError('recover', err)
    } finally {
      running = false
    }
    return { recovered }
  }

  /** 一轮对话结束:只要该会话「未摘要消息数」达到阈值就摘要 + 刷新 today。
   *  不再依赖内存计数器(插件重载/漏事件会让计数器错位导致永不触发)。 */
  function notifyTurn(session) {
    if (!enabled()) return null
    const sessionId = sessionIdOf(session)
    if (!sessionId) return null
    let fresh = Infinity
    try {
      const messages = extractConversationMessages(readSessionEvents(session))
      const prev = readSummary(paths, sessionId)
      const cursor = prev ? prev.cursorSeq : 0
      fresh = messages.filter((m) => m.seq > cursor).length
    } catch { fresh = Infinity }
    const threshold = Math.max(1, Number(config.turnsPerSummary) || 10)
    if (fresh < threshold) return null
    return (async () => {
      await runDailyJob()
      const out = await summarizeSession(session, { trigger: 'threshold', threshold })
      if (out && out.ok) await compileTodayIfDirty()
      return out
    })().catch((err) => { noteError('notifyTurn', err); return { ok: false, error: err } })
  }

  /** 会话结束:做一次 final 摘要。 */
  function notifySessionEnd(session) {
    if (!enabled()) return Promise.resolve()
    const sessionId = sessionIdOf(session)
    if (!sessionId) return Promise.resolve()
    turnCounts.delete(sessionId)
    return (async () => {
      await runDailyJob()
      const out = await summarizeSession(session, { trigger: 'session_end' })
      if (out && out.ok) await compileTodayIfDirty()
      return out
    })().catch((err) => { noteError('notifySessionEnd', err); return { ok: false, error: err } })
  }

  return {
    tick,
    recover,
    notifyTurn,
    notifySessionEnd,
    summarizeSession,
    compileTodayIfDirty,
    runDailyJob,
    getHealth: () => ({ ...health }),
    getLastDailyDate: () => lastDailyDate,
    setLastDailyDate: (d) => { lastDailyDate = d },
  }
}

/**
 * 常驻启动:注册 turn/session 事件驱动 + 定时兜底,返回带 engine 的销毁器。
 * @returns {(() => void) & { engine: ReturnType<typeof createMemoryTicker> }}
 */
export function startMemoryTicker(c, config, paths) {
  const engine = createMemoryTicker(c, config, paths)
  const disposers = []

  // 心跳:把「收到多少 turn/end、上次自动整理/回收时间、enabled」落到文件,便于无授权自检。
  const stats = { events: 0, lastEventAt: null, lastTickAt: null, lastRecoverAt: null, lastErrorAt: null, lastError: null }
  let lastBeatMs = 0
  const beat = (patch) => {
    if (patch) Object.assign(stats, patch)
    const now = Date.now()
    if (now - lastBeatMs < 800) return
    lastBeatMs = now
    try {
      mkdirSync(paths.root, { recursive: true })
      const health = typeof engine.getHealth === 'function' ? engine.getHealth() : {}
      writeFileSync(join(paths.root, 'ticker-heartbeat.json'), JSON.stringify({
        updatedAt: new Date().toISOString(),
        enabled: Boolean(config.memoryEnabled && config.autoCompile && config.provider && config.model),
        provider: config.provider || '', model: config.model || '',
        tickIntervalSeconds: config.tickIntervalSeconds || 60,
        ...stats, health,
      }, null, 2) + '\n')
    } catch { /* ignore */ }
  }

  // 主触发:每轮对话结束 / 会话结束(global 跨会话观察)
  if (typeof c.on === 'function') {
    try {
      disposers.push(c.on('session/event', (session, event) => {
        if (!event || event.type !== 'turn/end') return
        stats.events += 1
        beat({ lastEventAt: new Date().toISOString() })
        try {
          const p = engine.notifyTurn(session)
          if (p && typeof p.catch === 'function') p.catch(() => {})
        } catch { /* 事件回调绝不抛出 */ }
      }, { global: true }))
    } catch { /* 该宿主不支持此事件则退回轮询 */ }
    try {
      disposers.push(c.on('session/disposed', (session) => {
        try {
          const p = engine.notifySessionEnd(session)
          if (p && typeof p.catch === 'function') p.catch(() => {})
        } catch { /* ignore */ }
      }, { global: true }))
    } catch { /* ignore */ }
  }

  const cleanups = []
  const disposeHandle = (h) => {
    try {
      if (typeof h === 'function') h()
      else if (h && typeof h.dispose === 'function') h.dispose()
      else if (h && typeof h[Symbol.dispose] === 'function') h[Symbol.dispose]()
    } catch { /* ignore */ }
  }
  // 优先用注入后的宿主 ctx.setTimeout/ctx.setInterval(cordis timer 服务,随 fiber 销毁;
  // 若宿主确实没有 timer 服务则退回全局定时器)。绝不自行托管进程、不扫描会话文件。
  const scheduleTimeout = (fn, ms) => {
    try {
      if (typeof c.setTimeout === 'function') {
        const h = c.setTimeout(fn, ms)
        cleanups.push(() => disposeHandle(h))
        return
      }
    } catch { /* 无 timer 服务,回退全局 */ }
    const t = setTimeout(fn, ms); if (t && t.unref) t.unref(); cleanups.push(() => clearTimeout(t))
  }
  const scheduleInterval = (fn, ms) => {
    try {
      if (typeof c.setInterval === 'function') {
        const h = c.setInterval(fn, ms)
        cleanups.push(() => disposeHandle(h))
        return
      }
    } catch { /* 无 timer 服务,回退全局 */ }
    const t = setInterval(fn, ms); if (t && t.unref) t.unref(); cleanups.push(() => clearInterval(t))
  }

  const runRecover = () => { beat({ lastRecoverAt: new Date().toISOString() }); engine.recover().catch(() => {}) }
  // 启动立即补偿一次(不等定时器;插件一旦加载就能整理既有会话),5s 再兜一次
  runRecover()
  scheduleTimeout(runRecover, 5000)

  const intervalMs = Math.max(30000, (config.tickIntervalSeconds || 60) * 1000)
  scheduleInterval(() => {
    beat({ lastTickAt: new Date().toISOString() })
    engine.tick().catch((e) => { beat({ lastErrorAt: new Date().toISOString(), lastError: String((e && e.message) || e) }) })
  }, intervalMs)

  const dispose = () => {
    for (const fn of cleanups) { try { fn() } catch { /* ignore */ } }
    for (const d of disposers) { try { if (typeof d === 'function') d(); else if (d && typeof d.dispose === 'function') d.dispose() } catch { /* ignore */ } }
  }
  dispose.engine = engine
  dispose.stats = stats
  return dispose
}
