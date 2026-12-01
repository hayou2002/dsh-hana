/**
 * 经验库工具:recall_experience / record_experience。
 *
 * 移植自 openhanako lib/tools/experience.ts,适配 DSH 的 ctx.tools.register 工具契约。
 *   - recall_experience:无参返回分类索引;带 category 返回该分类条目(渐进式披露)
 *   - record_experience:把一句话经验写入分类并重建索引
 *
 * 这两个工具就是 Hana「自主整理经验」的机制:不靠用户下命令,由模型在对话里
 * 主动调用——开始具体任务前 recall,被纠正/踩坑/摸索出有效做法时 record。
 */

import { readCategories, readExperienceIndex, recordExperienceEntry } from './experience.js'

const textOutput = {
  schema: { type: 'object', properties: { text: { type: 'string' } }, required: [] },
  render: (_args, value) => [{ type: 'text', text: String((value && value.text) || '') }],
}

/**
 * @param {ReturnType<import('./paths.js').memoryPaths>} paths
 */
export function createExperienceTools(paths) {
  const recallTool = {
    name: 'recall_experience',
    description:
      'Browse the experience library (lessons on "how to handle similar tasks next time"). ' +
      'Without parameters, returns an overview of all categories. With a category name, returns the specific experiences in that category. ' +
      'Before starting a concrete task (writing code, research, creating documents, analyzing problems, etc.), check this tool first for relevant experience. ' +
      'Not needed for casual chat or everyday Q&A.',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', description: 'Category name. Omit to get an overview of all categories' },
      },
      required: [],
    },
    output: textOutput,
    execute: async (args) => {
      const category = args && typeof args.category === 'string' ? args.category.trim() : ''
      if (!category) {
        const index = readExperienceIndex(paths).trim()
        return { text: index ? '经验库索引（用 category 查看某类细节）：\n\n' + index : '经验库暂无内容。' }
      }
      const doc = readCategories(paths).find((c) => c.name === category)
      if (!doc || !doc.entries.length) {
        return { text: '未找到经验分类「' + category + '」。可先不带参数查看索引。' }
      }
      const body = doc.entries.map((e, i) => (i + 1) + '. ' + e).join('\n')
      return { text: '# ' + doc.name + '\n\n' + body }
    },
  }

  const recordTool = {
    name: 'record_experience',
    description:
      'Record a lesson learned to the experience library (a reusable "how to handle similar tasks next time" note). ' +
      'Use proactively when: the user points out a mistake and explains the correct approach; the user shows frustration or repeatedly emphasizes something; ' +
      'you discover an effective method after trying multiple approaches; the user says "from now on do/don\'t do this"; or you hit a pitfall. ' +
      'Do not wait for the user to say "remember this". Each entry is one concise sentence.',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', description: "Category, a 2-4 word phrase, e.g. 'tool usage', 'search tips', 'response style'" },
        content: { type: 'string', description: 'The specific experience, concise and direct, one sentence' },
      },
      required: ['category', 'content'],
    },
    output: textOutput,
    execute: async (args) => {
      try {
        const category = String((args && args.category) || '').trim().replace(/^#+\s*/, '').trim()
        const content = String((args && args.content) || '').trim()
        if (!category || !content) return { text: '参数不完整：category 与 content 都不能为空。' }
        const result = recordExperienceEntry(paths, category, content)
        if (!result.added) return { text: '该经验已存在，未重复记录。' }
        return { text: '已记录经验 → 「' + result.name + '」：' + content }
      } catch (err) {
        return { text: '记录失败：' + (err && err.message ? err.message : String(err)) }
      }
    },
  }

  return [recallTool, recordTool]
}
