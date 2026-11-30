/**
 * show_card 工具(移植自 openhanako 的 show-card-tool)。
 *
 * DSH 适配:工具结果同时给出可读文本与一个 `hana-card` 围栏块。
 * 客户端注册了 conversation.chat.markdown.fence 的 hana-card 层,
 * 围栏内容会渲染成内联交互卡片。
 */

import { saveCard } from './cards.js'

/**
 * @param {ReturnType<import('../memory/paths.js').memoryPaths>} paths
 */
export function createShowCardTool(paths) {
  return {
    name: 'show_card',
    description:
      'Show visual content — SVG graphics, diagrams, charts, or interactive HTML — that renders inline in the ' +
      'conversation as an interactive card. Use for flowcharts, architecture diagrams, dashboards, data tables, ' +
      'calculators, timelines, or any visual content that benefits from spatial layout.\n' +
      'The code is rendered inside a sandboxed iframe with the design-system CSS variables pre-injected. ' +
      'Do NOT include DOCTYPE, <html>, <head>, or <body> tags — just content fragments.\n' +
      'IMPORTANT: Call hana_card_guide before your first show_card call to load the design system.',
    parameters: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description:
            'Short snake_case identifier for this visual. Must be specific and disambiguating — if the conversation ' +
            'has multiple visuals, this title alone should tell which one is referenced (e.g. q4_revenue_by_product_line). ' +
            'Also used as the download filename.',
        },
        code: {
          type: 'string',
          description:
            'HTML or SVG fragment to render. Do NOT include DOCTYPE, <html>, <head>, or <body> tags. ' +
            'Use CSS variables (--accent, --text, --bg-card, ...) for theming. Keep the background transparent. ' +
            '<script> executes after the fragment settles.',
        },
      },
      required: ['title', 'code'],
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          cardId: { type: 'string' },
          title: { type: 'string' },
          status: { type: 'string' },
        },
        required: ['cardId', 'status'],
      },
      render: (_args, value) => {
        const record = value && value.card
        if (!record) return [{ type: 'text', text: 'Card rendered.' }]
        return [
          { type: 'text', text: 'Card "' + record.title + '" rendered.' },
          { type: 'text', text: '\n```hana-card\n' + record.code + '\n```\n' },
        ]
      },
    },
    execute: async (args) => {
      const title = String((args && args.title) || 'card').trim() || 'card'
      const code = String((args && args.code) || '')
      if (!code.trim()) throw new Error('show_card requires a non-empty code fragment')
      const record = saveCard(paths, { title, code })
      return { cardId: record.cardId, title: record.title, status: 'rendered', card: record }
    },
  }
}
