/**
 * 数据布局(对齐 openhanako 的 agent 目录组织)。
 *
 * ~/.dsh/hana/
 *   memory/
 *     memory.md facts.md today.md week.md longterm.md
 *     pinned.md pinned-memory.json
 *     daily/{date}.md  summaries/{sessionId}.json  state/*.json
 *   experience.md                  ← 索引(自动生成)
 *   experience/{category}.md       ← 分类文件
 *   cards/{cardId}.json            ← 卡片(Hana 用会话 JSONL,这里落文件更易同步)
 *   sync/                          ← S3 同步状态
 *   config.json
 */

import { homedir } from 'node:os'
import { join } from 'node:path'

export function resolveHanaRoot() {
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'hana')
}

export function memoryPaths(root = resolveHanaRoot()) {
  const memoryDir = join(root, 'memory')
  return {
    root,
    memoryDir,
    dailyDir: join(memoryDir, 'daily'),
    summariesDir: join(memoryDir, 'summaries'),
    stateDir: join(memoryDir, 'state'),
    pinnedMd: join(memoryDir, 'pinned.md'),
    pinnedJson: join(memoryDir, 'pinned-memory.json'),
    memoryMd: join(memoryDir, 'memory.md'),
    factsMd: join(memoryDir, 'facts.md'),
    todayMd: join(memoryDir, 'today.md'),
    weekMd: join(memoryDir, 'week.md'),
    longtermMd: join(memoryDir, 'longterm.md'),
    factsJson: join(memoryDir, 'facts.json'),
    cardsDir: join(root, 'cards'),
    experienceIndex: join(root, 'experience.md'),
    experienceDir: join(root, 'experience'),
    syncDir: join(root, 'sync'),
    configFile: join(root, 'config.json'),
  }
}

export const MEMORY_SECTIONS = Object.freeze([
  { key: 'facts', label: '重要事实', fileName: 'facts.md' },
  { key: 'today', label: '今天', fileName: 'today.md' },
  { key: 'week', label: '本周早些时候', fileName: 'week.md' },
  { key: 'longterm', label: '长期情况', fileName: 'longterm.md' },
])
