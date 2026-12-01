/**
 * 经验库:移植 openhanako 的「索引 + 分类文件」结构。
 *
 *   experience.md            索引(自动生成:分类 / 条数 / 摘要 / 路径)
 *   experience/{name}.md      每个分类一个文件,内容为编号条目
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

function atomicWrite(filePath, text) {
  mkdirSync(join(filePath, '..'), { recursive: true })
  const tmp = filePath + '.tmp-' + process.pid + '-' + Date.now()
  writeFileSync(tmp, text, 'utf-8')
  renameSync(tmp, filePath)
}

function readText(filePath) {
  try { return readFileSync(filePath, 'utf-8') } catch (err) { if (err && err.code === 'ENOENT') return ''; throw err }
}

export function parseExperience(raw) {
  const text = String(raw || '')
  if (!text.trim()) return []
  const cats = []
  let cur = null
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^#\s+(.+?)\s*$/)
    if (m) { cur = { name: m[1].replace(/[（(]\d+\s*条[)）]\s*$/, '').trim(), entries: [] }; cats.push(cur); continue }
    if (!cur) continue
    if (/^→\s/.test(line.trim())) continue
    const entry = line.replace(/^\d+\.\s*/, '').trim()
    if (entry) cur.entries.push(entry)
  }
  return cats.filter((c) => c.name)
}

export function serializeExperience(cats) {
  const valid = (cats || []).filter((c) => c && c.name && Array.isArray(c.entries) && c.entries.length > 0)
  if (!valid.length) return ''
  return valid.map((c) => '# ' + c.name + '\n' + c.entries.map((e, i) => (i + 1) + '. ' + String(e).trim()).join('\n')).join('\n\n') + '\n'
}

function categoryFileName(name) {
  const slug = String(name).trim().replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 48) || 'category'
  const hash = createHash('sha1').update(String(name)).digest('hex').slice(0, 8)
  return slug + '-' + hash + '.md'
}

function categoryTitleFromFile(content) {
  const m = String(content).match(/^#\s+(.+?)\s*$/m)
  return m ? m[1].trim() : ''
}

function entriesFromFile(content) {
  return String(content).split(/\r?\n/).filter((l) => /^\d+\.\s/.test(l.trim())).map((l) => l.replace(/^\d+\.\s*/, '').trim())
}

/** 读取全部分类(来自 experience/*.md)。 */
export function readCategories(paths) {
  let names
  try { names = readdirSync(paths.experienceDir) } catch (err) { if (err && err.code === 'ENOENT') return []; throw err }
  const cats = []
  for (const name of names) {
    if (!name.endsWith('.md')) continue
    const content = readText(join(paths.experienceDir, name))
    const title = categoryTitleFromFile(content)
    if (!title) continue
    cats.push({ name: title, entries: entriesFromFile(content) })
  }
  return cats
}

export function rebuildIndex(paths, cats) {
  const valid = (cats || []).filter((c) => c && c.name && c.entries && c.entries.length)
  if (!valid.length) { atomicWrite(paths.experienceIndex, ''); return '' }
  const blocks = valid.map((c) => {
    let desc = c.entries.map((e) => (e.length > 20 ? e.slice(0, 20) + '…' : e)).join('; ')
    if (desc.length > 120) desc = desc.slice(0, 117) + '…'
    const file = categoryFileName(c.name)
    return '# ' + c.name + '（' + c.entries.length + ' 条）\n' + desc + '\n→ experience/' + file
  })
  const content = blocks.join('\n\n') + '\n'
  atomicWrite(paths.experienceIndex, content)
  return content
}

/** 整体替换经验库:重写分类文件、删除多余文件、重建索引。 */
export function writeCategories(paths, cats) {
  mkdirSync(paths.experienceDir, { recursive: true })
  const existing = new Set()
  try { for (const n of readdirSync(paths.experienceDir)) if (n.endsWith('.md')) existing.add(n) } catch { /* ignore */ }
  const keep = new Set()
  for (const c of cats || []) {
    if (!c || !c.name || !Array.isArray(c.entries) || c.entries.length === 0) continue
    const file = categoryFileName(c.name)
    keep.add(file)
    atomicWrite(join(paths.experienceDir, file), '# ' + c.name + '\n' + c.entries.map((e, i) => (i + 1) + '. ' + String(e).trim()).join('\n') + '\n')
  }
  for (const file of existing) {
    if (keep.has(file)) continue
    try { unlinkSync(join(paths.experienceDir, file)) } catch { /* ignore */ }
  }
  rebuildIndex(paths, cats)
  return readCategories(paths)
}

/** 兼容旧接口:读索引原文。 */
export function readExperience(paths) {
  return readText(paths.experienceIndex)
}

/** 读索引文件原文(recall 无参时返回)。 */
export function readExperienceIndex(paths) {
  return readText(paths.experienceIndex)
}

/**
 * 规范化分类名(移植自 openhanako experience.ts 的 normalizeExperienceCategory)。
 * 拒绝空名、控制字符、路径穿越等危险输入。
 */
export function normalizeExperienceCategory(category) {
  const title = String(category ?? '').trim()
  if (!title) throw new Error('invalid experience category')
  if (/[\0\r\n]/.test(title)) throw new Error('invalid experience category')
  if (title === '.' || title === '..') throw new Error('invalid experience category')
  if (title.includes('/') || title.includes('\\') || title.includes('..')) throw new Error('invalid experience category')
  if (/^[A-Za-z]:/.test(title)) throw new Error('invalid experience category')
  return title
}

/** 按分类名查找(精确匹配)。 */
export function findExperienceCategory(paths, name) {
  const target = normalizeExperienceCategory(name)
  return readCategories(paths).find((c) => c.name === target) || null
}

/**
 * 记录一条经验到分类文件并重建索引(移植自 openhanako recordEntry)。
 * @returns {{ added: boolean, name: string, reason?: string }}
 */
export function recordExperienceEntry(paths, category, content) {
  const name = normalizeExperienceCategory(category)
  const text = String(content ?? '').trim()
  if (!text) throw new Error('experience content must be non-empty')
  const cats = readCategories(paths)
  let cat = cats.find((c) => c.name === name)
  if (!cat) { cat = { name, entries: [] }; cats.push(cat) }
  if (cat.entries.includes(text)) return { added: false, name, reason: 'duplicate' }
  cat.entries.push(text)
  writeCategories(paths, cats)
  return { added: true, name }
}
