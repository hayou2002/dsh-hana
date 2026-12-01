/**
 * 「存储与清理」配置:只存覆盖项,落在 <hanaRoot>/cleanup.config.json。
 * 与记忆配置共用 root,但独立文件,避免与 memory 配置互相影响。
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** 完整过程保留期限可选值(天)。0 表示不自动清理。 */
export const RETENTION_CHOICES = [7, 14, 30, 60, 90, 180]
/** 自动删除归档对话可选值(天)。 */
export const AUTO_DELETE_CHOICES = [30, 90, 180, 365]

export const DEFAULT_CLEANUP_CONFIG = Object.freeze({
  /** 完整过程保留期限(天):超过该天数的子代理/工作流过程记录可被清理。 */
  retentionDays: 30,
  /** 自动删除归档对话(天):归档超过该天数的会话可被永久清理。 */
  autoDeleteArchivedDays: 90,
  /** 是否允许自动执行(默认关闭,避免擅自破坏;仅保存阈值)。 */
  autoEnabled: false,
})

export function cleanupConfigPath(root) {
  return join(root, 'cleanup.config.json')
}

export function normalizeCleanupConfig(raw) {
  const out = { ...DEFAULT_CLEANUP_CONFIG }
  if (!raw || typeof raw !== 'object') return out
  for (const key of Object.keys(DEFAULT_CLEANUP_CONFIG)) {
    const v = raw[key]
    if (v === undefined || v === null) continue
    if (typeof DEFAULT_CLEANUP_CONFIG[key] === 'number') {
      const n = Number(v)
      if (Number.isFinite(n) && n >= 0) out[key] = Math.floor(n)
    } else if (typeof DEFAULT_CLEANUP_CONFIG[key] === 'boolean') {
      out[key] = Boolean(v)
    }
  }
  return out
}

export function loadCleanupConfig(root) {
  try {
    const data = JSON.parse(readFileSync(cleanupConfigPath(root), 'utf-8'))
    return normalizeCleanupConfig(data)
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err instanceof SyntaxError)) return { ...DEFAULT_CLEANUP_CONFIG }
    throw err
  }
}

export function saveCleanupConfig(root, patch) {
  let current = { ...DEFAULT_CLEANUP_CONFIG }
  try { current = loadCleanupConfig(root) } catch { /* 首次写入 */ }
  const next = { ...current }
  for (const [key, value] of Object.entries(patch || {})) {
    if (value === undefined || value === null) continue
    next[key] = value
  }
  const normalized = normalizeCleanupConfig(next)
  mkdirSync(root, { recursive: true })
  const target = cleanupConfigPath(root)
  const tmp = target + '.tmp-' + process.pid + '-' + Date.now()
  writeFileSync(tmp, JSON.stringify(normalized, null, 2) + '\n', 'utf-8')
  renameSync(tmp, target)
  return normalized
}
