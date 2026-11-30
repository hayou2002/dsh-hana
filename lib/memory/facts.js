/**
 * 元事实库(先用 JSON;SQLite FTS5 之后可替换实现)。
 *
 * 结构:{ version:1, facts:[{ id, fact, tags[], time, sessionId, createdAt }] }
 * 对齐 openhanako 的 deep-memory 产物,供 search_memory 检索。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

export const FACTS_SCHEMA_VERSION = 1

function atomicWrite(filePath, text) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = filePath + '.tmp-' + process.pid + '-' + Date.now()
  writeFileSync(tmp, text, 'utf-8')
  renameSync(tmp, filePath)
}

function readJson(filePath) {
  try {
    return JSON.parse(readFileSync(filePath, 'utf-8'))
  } catch (err) {
    if (err && err.code === 'ENOENT') return null
    if (err instanceof SyntaxError) return null
    throw err
  }
}

export function loadFacts(paths) {
  const data = readJson(paths.factsJson)
  if (!data || data.version !== FACTS_SCHEMA_VERSION || !Array.isArray(data.facts)) {
    return { version: FACTS_SCHEMA_VERSION, facts: [] }
  }
  return { version: FACTS_SCHEMA_VERSION, facts: data.facts.filter((f) => f && typeof f.fact === 'string' && f.fact.trim()) }
}

export function saveFacts(paths, data) {
  atomicWrite(paths.factsJson, JSON.stringify({ version: FACTS_SCHEMA_VERSION, facts: data.facts }, null, 2) + '\n')
}

/** 归一化一条事实。 */
export function normalizeFact(raw, sessionId) {
  if (!raw || typeof raw.fact !== 'string' || !raw.fact.trim()) return null
  const tags = Array.isArray(raw.tags) ? [...new Set(raw.tags.map((t) => String(t).trim()).filter(Boolean))] : []
  return {
    id: String(raw.id || '').trim() || 'fact_' + randomUUID(),
    fact: raw.fact.trim(),
    tags,
    time: typeof raw.time === 'string' ? raw.time : null,
    sessionId: sessionId || raw.sessionId || null,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
  }
}

/** 批量追加;按 fact 文本去重。 */
export function addFacts(paths, raws, sessionId) {
  const data = loadFacts(paths)
  const seen = new Set(data.facts.map((f) => f.fact.toLowerCase()))
  let added = 0
  for (const raw of raws || []) {
    const fact = normalizeFact(raw, sessionId)
    if (!fact) continue
    const key = fact.fact.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    data.facts.push(fact)
    added += 1
  }
  if (added > 0) saveFacts(paths, data)
  return { added, total: data.facts.length }
}

/** 用某个 session 的新事实整体替换旧事实。 */
export function replaceFactsForSession(paths, raws, sessionId) {
  const data = loadFacts(paths)
  const kept = data.facts.filter((f) => f.sessionId !== sessionId)
  const next = kept.slice()
  const seen = new Set(next.map((f) => f.fact.toLowerCase()))
  for (const raw of raws || []) {
    const fact = normalizeFact(raw, sessionId)
    if (!fact) continue
    if (seen.has(fact.fact.toLowerCase())) continue
    seen.add(fact.fact.toLowerCase())
    next.push(fact)
  }
  saveFacts(paths, { version: FACTS_SCHEMA_VERSION, facts: next })
  return { replaced: next.length - kept.length, total: next.length }
}

/**
 * 检索:filters 之间是 AND,关键词按子串匹配 fact 或 tags。
 * @returns {Array} 最多 limit 条,按 createdAt 倒序。
 */
export function searchFacts(paths, { query, tags, dateFrom, dateTo, limit = 15 } = {}) {
  const data = loadFacts(paths)
  const q = String(query || '').trim().toLowerCase()
  const wantTags = Array.isArray(tags) ? tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean) : []
  const from = dateFrom ? Date.parse(dateFrom) : null
  const to = dateTo ? Date.parse(dateTo) : null
  const matched = data.facts.filter((f) => {
    if (q && !(f.fact.toLowerCase().includes(q) || f.tags.some((t) => t.toLowerCase().includes(q)))) return false
    if (wantTags.length && !wantTags.every((t) => f.tags.some((ft) => ft.toLowerCase() === t))) return false
    const ts = f.time ? Date.parse(f.time) : Date.parse(f.createdAt)
    if (from !== null && Number.isFinite(from) && (!Number.isFinite(ts) || ts < from)) return false
    if (to !== null && Number.isFinite(to) && (!Number.isFinite(ts) || ts > to)) return false
    return true
  })
  matched.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  return matched.slice(0, Math.max(0, limit))
}

export { existsSync }
