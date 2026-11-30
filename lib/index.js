/**
 * dsh-hana — host half entry.
 *
 * 导出形状必须平铺:name / inject / apply,不要 export default。
 * 具体装配在 ./host.js;此处只保留入口。
 */

import { registerHost } from './host.js'

export const name = 'dsh-hana'
export const inject = []

export function apply(ctx, config) {
  registerHost(ctx, config)
}
