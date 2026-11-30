/**
 * 汇编记忆的读写与装配。
 *
 * 结构沿用 openhanako:
 *   facts.md / today.md / week.md / longterm.md  →  assemble → memory.md
 * memory.md 是注入模型的最终产物。
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { MEMORY_SECTIONS } from './paths.js'

export const EMPTY_MEMORY_ZH = '(暂无记忆)'

function atomicWrite(filePath, text) {
  mkdirSync(dirname(filePath), { recursive: true })
  const tmp = filePath + '.tmp-' + process.pid + '-' + Date.now()
  writeFileSync(tmp, text, 'utf-8')
  renameSync(tmp, filePath)
}

function readText(filePath) {
  try {
    return readFileSync(filePath, 'utf-8')
  } catch (err) {
    if (err && err.code === 'ENOENT') return ''
    throw err
  }
}

/** 归一化单段正文:去掉首尾空行,把空段折叠为空串。 */
export function normalizeSectionBody(value) {
  const text = String(value ?? '').replace(/\r\n/g, '\n').trim()
  if (!text || text === '(暂无)' || text === '(none)' || text === EMPTY_MEMORY_ZH || text === '(No memory yet)') return ''
  return text
}

export function emptyCompiledMemory() {
  return Object.fromEntries(MEMORY_SECTIONS.map(({ key }) => [key, '']))
}

export function normalizeCompiledMemory(value = {}) {
  const source = value && typeof value === 'object' ? value : {}
  return Object.fromEntries(
    MEMORY_SECTIONS.map(({ key }) => [key, normalizeSectionBody(typeof source[key] === 'string' ? source[key] : '')]),
  )
}

export function hasCompiledMemory(compiled) {
  const normalized = normalizeCompiledMemory(compiled)
  return MEMORY_SECTIONS.some(({ key }) => Boolean(normalized[key]))
}

/** 从分段落文件读取;分段落缺省时回退解析 memory.md。 */
export function readCompiledMemory(paths) {
  const fromFiles = Object.fromEntries(
    MEMORY_SECTIONS.map(({ key, fileName }) => [key, readText(paths.memoryDir + '/' + fileName)]),
  )
  const fromMemoryMd = parseMemoryMd(readText(paths.memoryMd))
  return normalizeCompiledMemory(
    Object.fromEntries(MEMORY_SECTIONS.map(({ key }) => [key, fromFiles[key] || fromMemoryMd[key] || ''])),
  )
}

/** 解析 memory.md 的 ## 小节。 */
export function parseMemoryMd(content) {
  const result = emptyCompiledMemory()
  const text = String(content || '').trim()
  if (!text) return result
  const titleToKey = new Map([
    ['重要事实', 'facts'], ['key facts', 'facts'],
    ['今天', 'today'], ['today', 'today'],
    ['本周早些时候', 'week'], ['earlier this week', 'week'],
    ['长期情况', 'longterm'], ['long-term context', 'longterm'],
  ])
  let currentKey = null
  const chunks = Object.fromEntries(MEMORY_SECTIONS.map(({ key }) => [key, []]))
  for (const line of text.split(/\r?\n/)) {
    const heading = line.match(/^##\s+(.+?)\s*$/)
    if (heading) {
      currentKey = titleToKey.get(heading[1].trim().toLowerCase()) || null
      continue
    }
    if (currentKey) chunks[currentKey].push(line)
  }
  for (const { key } of MEMORY_SECTIONS) result[key] = normalizeSectionBody(chunks[key].join('\n'))
  return result
}

/** 装配 memory.md(空段省略)。 */
export function assembleMemory(compiled) {
  const normalized = normalizeCompiledMemory(compiled)
  const parts = []
  for (const { key, label } of MEMORY_SECTIONS) {
    if (!normalized[key]) continue
    parts.push('## ' + label)
    parts.push('')
    parts.push(normalized[key])
    parts.push('')
  }
  return parts.length ? parts.join('\n') : ''
}

/** 写回四段文件并重装配 memory.md。返回是否写入。 */
export function writeCompiledMemory(paths, compiled) {
  const normalized = normalizeCompiledMemory(compiled)
  if (!hasCompiledMemory(normalized)) return false
  mkdirSync(paths.memoryDir, { recursive: true })
  for (const { key, fileName } of MEMORY_SECTIONS) {
    atomicWrite(paths.memoryDir + '/' + fileName, normalized[key] ? normalized[key] + '\n' : '')
  }
  atomicWrite(paths.memoryMd, assembleMemory(normalized))
  return true
}

/** 读装配后的记忆正文;不存在或为空返回空串。 */
export function readMemoryMarkdown(paths) {
  return readText(paths.memoryMd).trim()
}

/** 读置顶记忆的人可读镜像。 */
export function readPinnedMarkdown(paths) {
  return readText(paths.pinnedMd).trim()
}

export { existsSync }
