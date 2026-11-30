/**
 * 记忆注入文本。
 *
 * 对齐 openhanako 的注入结构:记忆使用规则 + 置顶记忆 + 长期记忆,
 * 放在系统提示尾部(缓存分界之后)。
 */

export const MEMORY_RULES_ZH = [
  '## 记忆使用规则',
  '',
  '- 下面的置顶记忆与长期记忆是跨会话积累的,优先采信、不要重复询问。',
  '- 置顶记忆是用户明确要求"记住"的内容,任何时候都不要忘记或改写。',
  '- 长期记忆是自动整理的概览;需要细节时用 search_memory 检索事实库。',
  '- 用户说"记住/记一下/别忘"时调用 pin_memory;说"忘掉/删掉"时调用 unpin_memory。',
].join('\n')

/**
 * 组装注入文本。
 * @param {{ pinned?: string, memory?: string, maxChars?: number }} input
 * @returns {string} 空串表示没有可注入内容。
 */
export function buildMemoryPromptText(input = {}) {
  const pinned = String(input.pinned || '').trim()
  const memory = String(input.memory || '').trim()
  const maxChars = Number.isFinite(input.maxChars) ? input.maxChars : 8000

  if (!pinned && !memory) return ''

  const parts = [MEMORY_RULES_ZH, '']
  if (pinned) {
    parts.push('# 置顶记忆', '', pinned, '')
  }
  if (memory) {
    const clipped = memory.length > maxChars ? memory.slice(0, maxChars) + '\n…(已截断)' : memory
    parts.push('# 长期记忆', '', clipped, '')
  }
  return parts.join('\n').trim()
}
