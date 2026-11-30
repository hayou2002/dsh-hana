# DSH 宿主/客户端契约 · 已核实事实

> 来源:官方包类型声明(从 npm 拉取 @deepseek-ai/* @0.2.2-rc.5)+ 热加载探针 + 官方客户端源码。
> **教训**:不要用 llm.prepareCall 做猜测式探测 —— 少传 provider 会触发真实请求,报 NO_ADAPTER 并崩溃宿主。

## 一、Host 侧(插件 entry)

- 导出:`export const name`, `export const inject`(可空), `export function apply(ctx, config)`。不得 export default。
- **不能**在插件里 `import '@deepseek-ai/*'`(解析失败)。一律通过 `ctx.get('name')` / `ctx.inject([...], scoped => ...)` 取服务。
- 冷启动时服务未就绪:必须在 `ctx.inject(['tools','systemPrompt','llm','agents','webServer','sessionPersistence'], c => {...})` 里等齐再用;直接 `ctx.get` 在 apply 早期会得到 null。
- 可用服务(实测):tools, systemPrompt, llm, webServer, connection, agents, settings, sessionPersistence, commands, skills, storage, jobs, approval, sessionTitle。

### 工具注册
- `ctx.tools.register(definition, options?): () => void`(返回注销器;用 `ctx.effect(() => register(...))` 管理生命周期)。
- definition 是**普通对象**(defineTool 只是身份函数,可不依赖):
  ```js
  { name, description,
    parameters: { type:'object', properties:{...}, required:[...] }, // JSON Schema
    output: { schema: {type:'object', ...}, render: (args,value)=>[{type:'text',text:...}] },
    execute: async (args, exec) => <json value>,
    presentCall?: (args) => ToolCallView }
  ```
- 呈现卡片(ToolCallView/ToolResultView)是**封闭枚举**: generic / terminal / diff / search / read / web。**没有自定义 HTML 卡片**。

### 系统提示注入
- `ctx.systemPrompt.section({ name, order, text: string | (ctx)=>string, interpolate?:boolean }): () => void`
- `ctx.systemPrompt.context({ name, order, text, interpolate?, keepOnRuntimeContextOff? })` —— 动态上下文,物化为 user-role 快照。
- section 升序拼接;text 可为函数,每次装配求值(适合读实时记忆)。

### LLM 调用(官方类型)
- `const prepared = await llm.prepareCall({ provider, model, reasoningEffort?, temperature?, maxTokens?, stop? })`
- `const chunks = prepared.stream({ provider, model, system?, messages, tools?, maxTokens?, temperature?, stop?, signal? })` → `AsyncIterable<StreamChunk>`
- 或用 `llm.stream(GenerateOptions)` 直接流式。
- GenerateOptions: `{ provider, model, messages: RequestMessage[], system?, tools?, temperature?, maxTokens?, stop?, signal?, sessionId?, purpose? }`
- 消息:`{ role:'user'|'assistant'|'system'|'tool'|'developer', content: ContentBlock[] }`;文本块 `{ type:'text', text }`。
- **必须显式传 provider + model**;缺失即 NO_ADAPTER 崩溃。

### 会话
- `agents.list()` → Agent[];`agent.session.header`={id,cwd,agentPreset,...};`agent.session.eventsSnapshot`(事件数组)。
- `sessionPersistence.locate(header)` → `{kind:'jsonl', path}`;日志在 `~/.dsh/sessions/--<slug>--/session-<id>/session.v4.jsonl.zstd`。
- 会话是 event-sourced;事件类型见 `@deepseek-ai/dsh-session/known-event-types`。

## 二、Client 侧(浏览器 bundle)

- `window.__ModuleLoader__.load({ id: <包名>, factory })`;factory 内平铺 `exports.apply/inject`;不 export default。
- 可 require 的模块(seed 白名单):react, react/jsx-runtime, react-dom, react-dom/client, @deepseek-ai/cordis, dsh-client-store, dsh-client-ui-slots, dsh-client-ui-primitives, dsh-client-ui-dockkit。
- 插槽真实键名(来自 dsh-client-ui-chat/session-manager 等):
  - `conversation.chat.markdown.fence`(**hoc**,key=语言;官方已占用 math/diff/patch)—— 可注册自定义语言的内联渲染层。**showcard 走这里**
  - `conversation.chat.node`(**keyed**,key=ChatNodeKind)
  - `conversation.session.header.actions`(list)
  - `settings.section`, `settings.plugin.item`, `plugins.bundle.config`
  - `sidebar.footer.action`, `sidebar.session.row.leading`, `sidebar.workspaces.session.menu.item`, `sidebar.session.row.hover`
  - `shell.overlay`(list)
- ChatNodeKind 是 `Extract<keyof ChatNodeDataMap,string>`,ChatNodeDataMap 可 merge 扩展;但把 session 事件投影成新节点需要改 snapshot-builder(工程量大)。**故 showcard 采用 markdown fence 层**。

## 三、插件装配与热加载(桌面版)

- profile:`~/.dsh/profiles/desktop`(Electron 独占管理,不能用 CLI --dump-config)。
- 安装:`dsh plugin --profile desktop add link:<项目路径>`(会写 dependencies + bundles)。
- **热加载不可靠**:有时立刻重组,有时要版本变更/重启。**不要靠热加载反复试错**。
- desktop profile 的 cordis.patch.yml 被「禁用第三方插件」安全模式改动过;改动前务必备份。

## 四、showcard 适配结论

| openhanako | DSH 适配 |
| --- | --- |
| show_card 工具返回 {cardId,title,code} | Host 工具保留;结果附带 ```hana-card 围栏文本 |
| 服务端 /api/cards/:id 下发带 CSP 的 HTML | 可保留路由;或直接用 sandbox iframe + srcdoc |
| 客户端 InteractiveCard 组件(自定义 block) | 注册 `conversation.chat.markdown.fence` 的 `hana-card` HOC 层,renders iframe |
| card-guide 设计手册 | 工具原样移植,主题变量改为 DSH 令牌 |
