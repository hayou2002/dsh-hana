/**
 * 记忆系统的文件布局。
 *
 * 全部落在 $DSH_HOME/hana/ 下,与其它插件(以及旧记忆插件)的目录互不干扰。
 */

import { homedir } from 'node:os'
import { join } from 'node:path'

/** @returns {string} hana 数据根。 */
export function resolveHanaRoot() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'hana')
}

/**
 * 解析记忆系统的全部路径。
 * @param {string} [root] 覆盖 hana 根目录(测试用)。
 */
export function memoryPaths(root = resolveHanaRoot()) {
  const memoryDir = join(root, 'memory')
  const dailyDir = join(memoryDir, 'daily')
  const summariesDir = join(memoryDir, 'summaries')
  const stateDir = join(memoryDir, 'state')
  return {
    root,
    memoryDir,
    dailyDir,
    summariesDir,
    stateDir,
    pinnedMd: join(root, 'pinned.md'),
    pinnedJson: join(root, 'pinned-memory.json'),
    memoryMd: join(memoryDir, 'memory.md'),
    factsMd: join(memoryDir, 'facts.md'),
    todayMd: join(memoryDir, 'today.md'),
    weekMd: join(memoryDir, 'week.md'),
    longtermMd: join(memoryDir, 'longterm.md'),
    factsJson: join(memoryDir, 'facts.json'),
    cardsDir: join(root, 'cards'),
  }
}

/** 记忆段标题(与 openhanako 保持一致)。 */
export const MEMORY_SECTIONS = Object.freeze([
  { key: 'facts', label: '重要事实', fileName: 'facts.md' },
  { key: 'today', label: '今天', fileName: 'today.md' },
  { key: 'week', label: '本周早些时候', fileName: 'week.md' },
  { key: 'longterm', label: '长期情况', fileName: 'longterm.md' },
])
