/**
 * 经验库:移植 openhanako experience 的渐进式披露结构。
 *
 * 存储:~/.dsh/hana/experience.md,格式:
 *   # 分类名
 *   1. 条目
 *   2. 条目
 * 同一分类多段会合并;编号由序列化重排。
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export function experiencePath(root) {
  return join(root, 'experience.md')
}

export function parseExperience(raw) {
  const text = String(raw || '')
  if (!text.trim()) return []
  const cats = []
  let cur = null
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^#\s+(.+?)\s*$/)
    if (m) {
      cur = { name: m[1].trim(), entries: [] }
      cats.push(cur)
      continue
    }
    if (!cur) continue
    const entry = line.replace(/^\d+\.\s*/, '').trim()
    if (entry) cur.entries.push(entry)
  }
  return cats.filter((c) => c.name)
}

export function serializeExperience(cats) {
  const valid = (cats || []).filter((c) => c && c.name && Array.isArray(c.entries) && c.entries.length > 0)
  if (!valid.length) return ''
  return valid
    .map((c) => '# ' + c.name + '\n' + c.entries.map((e, i) => (i + 1) + '. ' + String(e).trim()).join('\n'))
    .join('\n\n') + '\n'
}

export function readExperience(root) {
  try {
    return readFileSync(experiencePath(root), 'utf-8')
  } catch (err) {
    if (err && err.code === 'ENOENT') return ''
    throw err
  }
}

export function writeExperience(root, cats) {
  const content = serializeExperience(cats)
  mkdirSync(root, { recursive: true })
  const target = experiencePath(root)
  const tmp = target + '.tmp-' + process.pid + '-' + Date.now()
  writeFileSync(tmp, content, 'utf-8')
  renameSync(tmp, target)
  return content
}
