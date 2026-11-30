/**
 * 记忆工具定义(普通对象;不依赖 defineTool)。
 */

import { addPinnedMemoryItem, readPinnedMemoryItems, removePinnedMemoryItems } from './pinned.js'
import { searchFacts, loadFacts } from './facts.js'
import { readMemoryMarkdown } from './store.js'

const jsonOutput = (properties) => ({
  schema: { type: 'object', properties, required: [] },
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
})

/**
 * @param {ReturnType<import('./paths.js').memoryPaths>} paths
 */
export function createMemoryTools(paths) {
  const pinTool = {
    name: 'pin_memory',
    description:
      'Save an item to pinned memory. Use when the user says "remember this", "note this down", "don\'t forget". ' +
      'Pinned memories are always kept in context.',
    parameters: {
      type: 'object',
      properties: { content: { type: 'string', description: 'Content to remember' } },
      required: ['content'],
    },
    output: jsonOutput({ id: { type: 'string' }, content: { type: 'string' }, alreadyExists: { type: 'boolean' } }),
    execute: async (args) => {
      const result = addPinnedMemoryItem(paths, args && args.content)
      if (result.alreadyExists) return { alreadyExists: true, content: String(args && args.content || '') }
      return { id: result.item.id, content: result.item.content, alreadyExists: false }
    },
  }

  const unpinTool = {
    name: 'unpin_memory',
    description:
      'Remove an item from pinned memory. Use when the user says "forget xxx" or "delete this memory". ' +
      'Supports fuzzy matching: any item containing the keyword is removed.',
    parameters: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'Pinned memory entity id returned by pin_memory' },
        keyword: { type: 'string', description: 'Keyword of the memory to remove, matched fuzzily' },
      },
      required: [],
    },
    output: jsonOutput({ removedCount: { type: 'number' }, removed: { type: 'array' } }),
    execute: async (args) => {
      const result = removePinnedMemoryItems(paths, { id: args && args.id, keyword: args && args.keyword })
      return { removedCount: result.removed.length, removed: result.removed.map((i) => i.content) }
    },
  }

  const searchTool = {
    name: 'search_memory',
    description:
      'Search the long-term fact store. Use when the user asks about something from earlier conversations ' +
      'and the summary in context does not contain enough detail.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Free-text keyword to match fact text or tags' },
        tags: { type: 'array', items: { type: 'string' }, description: 'Require every tag (AND)' },
        date_from: { type: 'string', description: 'ISO date lower bound' },
        date_to: { type: 'string', description: 'ISO date upper bound' },
      },
      required: [],
    },
    output: jsonOutput({ count: { type: 'number' }, items: { type: 'array' } }),
    execute: async (args) => {
      const items = searchFacts(paths, {
        query: args && args.query,
        tags: args && args.tags,
        dateFrom: args && args.date_from,
        dateTo: args && args.date_to,
      })
      return { count: items.length, items }
    },
  }

  const statusTool = {
    name: 'memory_status',
    description: 'Report the current memory store: pinned count, fact count, and whether a compiled memory exists.',
    parameters: { type: 'object', properties: {}, required: [] },
    output: jsonOutput({
      pinned: { type: 'number' },
      facts: { type: 'number' },
      hasCompiledMemory: { type: 'boolean' },
      compiledChars: { type: 'number' },
    }),
    execute: async () => {
      const pinned = readPinnedMemoryItems(paths)
      const facts = loadFacts(paths)
      const memory = readMemoryMarkdown(paths)
      return { pinned: pinned.length, facts: facts.facts.length, hasCompiledMemory: Boolean(memory), compiledChars: memory.length }
    },
  }

  return [pinTool, unpinTool, searchTool, statusTool]
}
