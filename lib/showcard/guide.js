/**
 * showcard 设计手册工具(移植自 openhanako 的 card-guide-tool)。
 *
 * 手册正文放在 handbook.md,避免在 JS 模板字符串里处理大量反引号/尖括号。
 */

import { readFileSync } from 'node:fs'

export const HANDBOOK = readFileSync(new URL('./handbook.md', import.meta.url), 'utf8')

export function createCardGuideTool() {
  return {
    name: 'hana_card_guide',
    description:
      'Returns the Interactive Card Design Handbook — CSS variables, typography, color, component specs, ' +
      'forbidden patterns, and templates. Call before your first show_card call. Do not narrate this call.',
    parameters: { type: 'object', properties: {}, required: [] },
    output: {
      schema: { type: 'object', properties: { handbook: { type: 'string' } }, required: ['handbook'] },
      render: (_args, value) => [{ type: 'text', text: value && value.handbook ? value.handbook : HANDBOOK }],
    },
    execute: async () => ({ handbook: HANDBOOK }),
  }
}
