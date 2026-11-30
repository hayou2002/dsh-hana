/**
 * 卡片持久化:按 id 存 JSON,供路由/面板/历史恢复读取。
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

let _seq = 0

export function generateCardId() {
  _seq += 1
  const ts = Date.now().toString(36)
  const seq = _seq.toString(36)
  const rand = Math.random().toString(36).slice(2, 6)
  return 'c_' + ts + '_' + seq + '_' + rand
}

const CARD_ID_RE = /^[A-Za-z0-9_-]{1,128}$/

export function isValidCardId(id) {
  return typeof id === 'string' && CARD_ID_RE.test(id)
}

export function cardPath(paths, id) {
  return join(paths.cardsDir, id + '.json')
}

export function saveCard(paths, { title, code, id }) {
  const cardId = isValidCardId(id) ? id : generateCardId()
  const record = {
    cardId,
    title: String(title || 'card').slice(0, 200),
    code: String(code || ''),
    createdAt: new Date().toISOString(),
  }
  mkdirSync(paths.cardsDir, { recursive: true })
  const target = cardPath(paths, cardId)
  const tmp = target + '.tmp-' + process.pid + '-' + Date.now()
  writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', 'utf-8')
  renameSync(tmp, target)
  return record
}

export function readCard(paths, id) {
  if (!isValidCardId(id)) return null
  try {
    return JSON.parse(readFileSync(cardPath(paths, id), 'utf-8'))
  } catch (err) {
    if (err && err.code === 'ENOENT') return null
    if (err instanceof SyntaxError) return null
    throw err
  }
}

export function listCards(paths, limit = 50) {
  if (!existsSync(paths.cardsDir)) return []
  const out = []
  for (const name of readdirSync(paths.cardsDir)) {
    if (!name.endsWith('.json')) continue
    const id = name.slice(0, -5)
    const card = readCard(paths, id)
    if (card) out.push({ cardId: card.cardId, title: card.title, createdAt: card.createdAt })
  }
  out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
  return out.slice(0, limit)
}
