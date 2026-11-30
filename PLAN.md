# dsh-hana · 移植方案(PLAN)

> 目标:把 openhanako 的「分层长期记忆」与「交互卡片(showcard)」移植并适配成 DeepSeek Harness 桌面版插件。
> 源:D:\AI\OH-Workspace\projects\openhanako-src(HEAD 9a6cabf)
> 目标:本仓库 D:\AI\OH-Workspace\projects\dsh-hana

## 一句话

给 DeepSeek Harness 装上一套**会自己整理的分层记忆**(置顶 / 今日 / 本周 / 长期 / 每日流水 / 可检索事实),以及一套**能画图的内联交互卡片**(showcard),两者都按桌面版插件交付。

## 归属

| 能力 | 归属 | 落点 |
| --- | --- | --- |
| 记忆存储 / 编译 / 调度 / 检索 | Host | `ctx.tools` + 系统提示 + 定时任务 |
| 记忆工具(pin / unpin / search) | Host | `ctx.tools.register` |
| 卡片工具(show_card / card_guide) | Host | `ctx.tools.register` |
| 卡片 HTML 包壳与路由 | Host | `ctx.webServer` |
| 卡片 iframe 渲染 | Client | 客户端 bundle |
| 记忆查看/管理面板 | Client | 客户端 bundle |
| 配置(模型、开关、时区) | Host | 插件配置 schema |

## 目录结构(单包双域)

```
dsh-hana/
  package.json               # name=dsh-hana, dsh.bundle.patch, dsh.client
  cordis.patch.yml           # 把 host 半插进 profile
  icon.svg
  locale/{zh,en}.json
  lib/
    index.js                 # host 入口:装配两侧
    memory/
      paths.js               # 存储根与文件布局
      store.js               # pinned.md / memory.md / summaries / daily / state
      summary.js             # session 滚动摘要
      compile.js             # 摘要 → 分层 Markdown
      ticker.js              # turn-based 调度
      facts.js               # 事实库 + 检索(先 JSON,后 SQLite FTS5)
      search.js              # search_memory 工具
      pin.js                 # pin_memory / unpin_memory 工具
      prompts/               # 从 openhanako 迁来的提示词
      adapters/
        llm.js               # 统一 LLM 调用(DSH 服务)
        session.js           # 会话读取适配
        prompt.js            # 系统提示注入适配
    showcard/
      tool.js                # show_card
      guide.js               # card_guide(设计手册)
      document.js            # HTML 包壳(纯字符串,可单测)
      routes.js              # PUT/GET /api/cards/:id
    client/
      index.js               # __ModuleLoader__ 工厂
      card/                  # iframe 卡片渲染
      memory/                # 记忆面板
  test/
  docs/
```

## 移植矩阵(openhanako → dsh-hana 的必改点)

| 源 | 目标 | 必须适配 |
| --- | --- | --- |
| `lib/memory/session-summary.ts` | `memory/summary.js` | 会话来源换成 DSH;LLM 换成适配器 |
| `lib/memory/compile.ts` | `memory/compile.js` | 纯文件逻辑基本可搬;LLM 调用改适配器;i18n 简化 |
| `lib/memory/memory-ticker.ts` | `memory/ticker.js` | 触发源从会话协调器换成 DSH 事件/轮次计数 |
| `lib/memory/fact-store.ts` | `memory/facts.js` | better-sqlite3 在桌面版可用性待验,先 JSON 后 SQLite |
| `lib/memory/pinned-memory-store.ts` + `lib/tools/pinned-memory.ts` | `memory/store.js` + `memory/pin.js` | 工具 schema 换成 DSH 形式;去掉 PII/i18n 依赖 |
| `lib/memory/memory-search.ts` | `memory/search.js` | 频道作用域去掉,保留 query/tags/date |
| `lib/tools/show-card-tool.ts` | `showcard/tool.js` | 工具结果形状换成 DSH |
| `lib/tools/card-guide-tool.ts` | `showcard/guide.js` | 设计手册全文可复用,Hana 主题变量改 DSH 令牌 |
| `server/cards/card-document.ts` | `showcard/document.js` | 纯字符串包壳,可直接搬;主题变量改 DSH |
| `server/routes/cards.ts` | `showcard/routes.js` | 路由 API 换成 DSH webServer |
| `desktop/.../InteractiveCard.tsx` | `client/card/` | React 组件可参考行为,渲染入口换成 DSH 客户端契约 |

## 进度(2026-11-30)

| 里程碑 | 状态 | 说明 |
| --- | --- | --- |
| M0 基线 | 完成 | 脚手架、git、24 项自测 |
| M1 showcard | 完成 | 工具 + 包壳 + 存储 + 客户端 hana-card 围栏层(真实 GUI 已验证可拖动) |
| M2 记忆 MVP | 核心完成 | 存储/pin/unpin/search/status/系统提示注入;headless 实测跨会话召回成功 |
| M2 自动编译 | 完成 | 滚动摘要/today/daily/longterm/facts 流水,config 门控(默认关);36 测试 |
| M3 daily 传送带 | 完成 | 6 天窗口纯装配 + 滚出归档进 longterm |
| M4 记忆面板 | 完成 | 设置 → Hana 记忆与卡片:记忆/置顶/汇编/事实/经验五页 |
| M5 交付 | 进行中 | README/打包待做;设置面板 + 模型自动发现 + S3 同步已完成 |

### 已验证

- headless profile 真实加载:插件不破坏宿主,`memory_status` 可被模型调用。
- 跨会话记忆:`pin_memory` 写入 → 新会话读出 `blue-fox-42`。
- 24 项 `node --test` 全绿。

### 未验证

- (已解决) 客户端 hana-card 围栏层已在真实桌面 GUI 验证:卡片渲染且可拖动。

## 里程碑(原始计划)


- **M0 基线**:脚手架、git、单测框架、契约探针(见下)
- **M1 showcard 全链路**:工具 → 持久化 → HTTP 包壳 → 客户端 iframe 渲染
- **M2 记忆 MVP**:存储 + pin/unpin + 摘要 + 今日/长期编译 + 系统提示注入
- **M3 记忆增强**:daily 传送带、facts 检索、dream(可选)
- **M4 记忆面板**:查看/编辑/开关/时区
- **M5 交付**:双语 README、CHANGELOG、打包、真实界面截图

## 两个必须先验证的契约(阻塞 M1/M2)

1. **客户端能否在会话消息里渲染自定义块**
   - 若能:showcard 按 openhanako 的"工具结果 → 自定义块"路线做。
   - 若只能注册插槽:退化为 `shell.overlay` 卡片面板 + 消息内链接。
2. **Host 半能否直接调 LLM**
   - 若能:记忆编译/Ticker 直接调。
   - 若不能:改为"工具驱动"(模型主动调用 memory 维护工具)或子代理回调。

验证办法:写一个最小探针插件,装进 desktop profile,打印可用服务与插槽清单。

## 存储布局(目标)

```
%DSH_HOME%/hana/
  pinned.md
  pinned-memory.json
  memory/
    memory.md
    facts.md
    today.md
    week.md
    longterm.md
    facts.json            # 先用 JSON,SQLite 后置
    summaries/{sessionId}.json
    daily/{YYYY-MM-DD}.md
    state/{today,daily,editable-facts}.json
  dream/                  # 可选
```

## 明确不做

- 不参考、不复用 dsh-memory-evolve 或任何旧插件的代码。
- 不移植 openhanako 的人格/角色卡/团队/技能体系(只做记忆与卡片)。
- 不移植 Hana 的桌面主题、渠道、语音等无关模块。
