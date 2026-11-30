/**
 * 用户配置持久化:~/.dsh/hana/config.json(只存覆盖项)。
 * 运行期用同一个对象引用,tick 与路由共享,改配置无需重启。
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { normalizeConfig } from '../config.js'

export function configPath(root) {
  return join(root, 'config.json')
}

export function loadUserConfig(root) {
  try {
    const data = JSON.parse(readFileSync(configPath(root), 'utf-8'))
    return data && typeof data === 'object' && !Array.isArray(data) ? data : {}
  } catch (err) {
    if (err && err.code === 'ENOENT') return {}
    if (err instanceof SyntaxError) return {}
    throw err
  }
}

export function loadRuntimeConfig(root) {
  return normalizeConfig(loadUserConfig(root))
}

export function saveUserConfig(root, patch) {
  const current = loadUserConfig(root)
  const next = { ...current }
  for (const [key, value] of Object.entries(patch || {})) {
    if (value === undefined || value === null) continue
    next[key] = value
  }
  mkdirSync(root, { recursive: true })
  const target = configPath(root)
  const tmp = target + '.tmp-' + process.pid + '-' + Date.now()
  writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', 'utf-8')
  renameSync(tmp, target)
  return normalizeConfig(next)
}
