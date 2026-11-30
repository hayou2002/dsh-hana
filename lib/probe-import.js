// 探测:宿主是否为插件解析 @deepseek-ai/* 的静态 import。
// 这个文件故意用顶层静态 import;若解析失败,整个模块加载失败,
// 由 lib/index.js 用动态 import 捕获,不会影响插件本身。
import { defineTool } from '@deepseek-ai/dsh-tools'
import Schema from '@deepseek-ai/schemastery'
import { createUserMessage } from '@deepseek-ai/dsh-llm'

export const probe = {
  defineTool: typeof defineTool,
  Schema: typeof Schema,
  createUserMessage: typeof createUserMessage,
  defineToolKeys: defineTool ? Object.keys(defineTool) : null,
  schemaKeys: Schema ? Object.keys(Schema).slice(0, 20) : null,
}
