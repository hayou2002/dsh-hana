/**
 * 置顶记忆:移植自 openhanako 的 pinned-memory-store。
 *
 * 双写 pinned.md(人可读镜像)+ pinned-memory.json(真源),
 * 原子写入(tmp + rename),读取时若 md 比 json 新则回退解析 md。
 */

import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const PINNED_SCHEMA_VERSION = 1

function normalizeContent(value) {
  return String(value ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
}

function makeId(content, index = null) {
  if (index === null) return 'pin_' + randomUUID()
  const digest = createHash('sha256').update(String(index) + '\0' + content).digest('hex').slice(0, 20)
  return 'pin_' + digest
}

function normalizeItem(raw, index) {
  const content = normalizeContent(raw && raw.content)
  if (!content) return null
  const id = String((raw && raw.id) || '').trim() || makeId(content, index)
  const createdAt = typeof (raw && raw.createdAt) === 'string' && raw.createdAt.trim() ? raw.createdAt : null
  return createdAt ? { id, content, createdAt } : { id, content }
}

function serializeItems(items) {
  return {
    version: PINNED_SCHEMA_VERSION,
    items: items.map((item, index) => {
      const normalized = normalizeItem(item, index)
      if (!normalized) throw new Error('Pinned memory item content must be a non-empty string')
      return normalized
    }),
  }
}

export function renderPinnedMarkdown(items) {
  const lines = items.flatMap((item) => {
    const contentLines = normalizeContent(item.content).split('\n')
    return contentLines.map((line, index) => (index === 0 ? '- ' + line : '  ' + line))
  })
  return lines.length > 0 ? lines.join('\n') + '\n' : ''
}

function parseLegacyPinnedMarkdown(content) {
  const text = String(content ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const lines = text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n')
  const rawItems = []
  let current = null
  for (const line of lines) {
    const bullet = line.match(/^-\s(.*)$/)
    if (bullet) {
      if (current !== null) rawItems.push(current)
      current = bullet[1]
      continue
    }
    if (current === null) {
      if (line.trim()) current = line
      continue
    }
    current += '\n' + line.replace(/^ {2}/, '')
  }
  if (current !== null) rawItems.push(current)
  return rawItems.map((content, index) => normalizeItem({ id: makeId(content, index), content }, index)).filter(Boolean)
}

function atomicWrite(filePath, text) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = filePath + '.tmp-' + process.pid + '-' + Date.now()
  writeFileSync(tmp, text, 'utf-8')
  renameSync(tmp, filePath)
}

function readIfExists(filePath) {
  try {
    return readFileSync(filePath, 'utf-8')
  } catch (err) {
    if (err && err.code === 'ENOENT') return ''
    throw err
  }
}

function readStoreItems(storePath) {
  const parsed = JSON.parse(readFileSync(storePath, 'utf-8'))
  if (!parsed || parsed.version !== PINNED_SCHEMA_VERSION || !Array.isArray(parsed.items)) {
    throw new Error('Invalid pinned memory store schema in ' + storePath)
  }
  return serializeItems(parsed.items).items
}

function shouldPreferMarkdown(pinnedMd, pinnedJson) {
  try {
    return statSync(pinnedMd).mtimeMs > statSync(pinnedJson).mtimeMs + 1
  } catch (err) {
    if (err && err.code === 'ENOENT') return false
    throw err
  }
}

export function writePinnedMemoryItems(paths, items) {
  const data = serializeItems(items)
  atomicWrite(paths.pinnedMd, renderPinnedMarkdown(data.items))
  atomicWrite(paths.pinnedJson, JSON.stringify(data, null, 2) + '\n')
  return data.items
}

export function readPinnedMemoryItems(paths) {
  let items
  if (existsSync(paths.pinnedJson) && !shouldPreferMarkdown(paths.pinnedMd, paths.pinnedJson)) {
    items = readStoreItems(paths.pinnedJson)
  } else {
    items = parseLegacyPinnedMarkdown(readIfExists(paths.pinnedMd))
  }
  return writePinnedMemoryItems(paths, items)
}

export function addPinnedMemoryItem(paths, content) {
  const normalized = normalizeContent(content)
  if (!normalized) throw new Error('Pinned memory content must be a non-empty string')
  const items = readPinnedMemoryItems(paths)
  if (items.some((item) => item.content === normalized)) return { item: null, items, alreadyExists: true }
  const item = { id: makeId(normalized), content: normalized, createdAt: new Date().toISOString() }
  const next = writePinnedMemoryItems(paths, [...items, item])
  return { item: next[next.length - 1], items: next, alreadyExists: false }
}

export function removePinnedMemoryItems(paths, { id, keyword } = {}) {
  const normalizedId = String(id ?? '').trim()
  const normalizedKeyword = normalizeContent(keyword).toLowerCase()
  if (!normalizedId && !normalizedKeyword) throw new Error('Either id or keyword must be provided')
  const items = readPinnedMemoryItems(paths)
  const removed = []
  const remaining = []
  for (const item of items) {
    const matchesId = normalizedId && item.id === normalizedId
    const matchesKeyword = normalizedKeyword && item.content.toLowerCase().includes(normalizedKeyword)
    if (matchesId || matchesKeyword) removed.push(item)
    else remaining.push(item)
  }
  if (removed.length > 0) writePinnedMemoryItems(paths, remaining)
  return { removed, items: remaining }
}

export function replacePinnedMemoryItems(paths, contents) {
  const items = contents
    .map((content) => normalizeContent(content))
    .filter(Boolean)
    .map((content) => ({ id: makeId(content), content, createdAt: new Date().toISOString() }))
  return writePinnedMemoryItems(paths, items)
}
