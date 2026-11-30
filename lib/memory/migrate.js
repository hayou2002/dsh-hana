/** 旧布局(~/.dsh/hana/pinned.md 等)→ 新布局(memory/、experience/ 分类)。幂等。 */

import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { parseExperience, readCategories, writeCategories } from './experience.js'

export function migrateLegacyLayout(paths) {
  // 置顶记忆:root → memory/
  for (const pair of [[join(paths.root, 'pinned.md'), paths.pinnedMd], [join(paths.root, 'pinned-memory.json'), paths.pinnedJson]]) {
    try {
      if (existsSync(pair[0]) && !existsSync(pair[1])) {
        mkdirSync(paths.memoryDir, { recursive: true })
        renameSync(pair[0], pair[1])
      }
    } catch { /* 迁移失败不阻塞 */ }
  }
  // 旧单文件 experience.md → 分类目录
  try {
    if (existsSync(paths.experienceIndex) && readCategories(paths).length === 0) {
      const parsed = parseExperience(readFileSync(paths.experienceIndex, 'utf-8'))
      if (parsed.length) writeCategories(paths, parsed)
    }
  } catch { /* ignore */ }
}
