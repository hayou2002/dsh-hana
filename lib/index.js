/**
 * dsh-hana — host half.
 *
 * 注意:此文件保持完全惰性。宿主契约探针曾因调用 llm.prepareCall 触发真实请求
 * 导致 NO_ADAPTER 崩溃;诊断改为纯读取,且默认不在启动路径上执行。
 */

export const name = 'dsh-hana'
export const inject = []

export function apply() {
  // inert by design; features land once contracts are verified without side effects
}
