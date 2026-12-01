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

export const EXPERIENCE_RULES_ZH = [
  '## 经验库使用规则',
  '',
  '- 你有一个可复用的经验库,按分类存放「以后遇到类似任务怎么做」的教训与有效做法。',
  '- 开始具体任务(写代码、调研、写文档、分析问题等)前,先调用 recall_experience 查看相关经验;日常闲聊不必。',
  '- 当用户纠正你的错误并说明正确做法、用户表达不满或反复强调、你试了几种方法后找到有效做法、或踩到坑时,主动调用 record_experience 记一条。',
  '- 每条经验写成一句话,category 用 2-4 个字的分类名。不要等用户说"记住"才记,这是你自主学习的一部分。',
].join('\n')

/**
 * 组装经验库注入文本:使用规则 + 分类索引(与 openhanako 的渐进式披露一致,
 * 细节留给 recall_experience)。
 * @param {{ categories?: Array<{name:string,entries:string[]}>, maxChars?: number }} input
 */
export function buildExperiencePromptText(input = {}) {
  const cats = Array.isArray(input.categories)
    ? input.categories.filter((c) => c && c.name && Array.isArray(c.entries) && c.entries.length)
    : []
  const maxChars = Number.isFinite(input.maxChars) ? input.maxChars : 4000
  const parts = [EXPERIENCE_RULES_ZH]
  if (cats.length) {
    parts.push('', '### 现有经验分类')
    for (const c of cats) {
      const desc = c.entries.map((e) => (e.length > 30 ? e.slice(0, 30) + '…' : e)).join('; ')
      parts.push('- ' + c.name + '(' + c.entries.length + ' 条):' + (desc.length > 120 ? desc.slice(0, 120) + '…' : desc))
    }
  }
  const text = parts.join('\n').trim()
  return text.length > maxChars ? text.slice(0, maxChars) + '\n…(已截断)' : text
}
