# Changelog

## 0.1.9 — 移除卡片拆分后的遗留代码

### 清理

- 删除 `lib/showcard/`：`buildDocument` / `CardFence` 围栏渲染、`show_card` 与 `hana_card_guide` 工具、卡片存储与手册。这些能力已完全由独立插件 `dsh-hana-cards` 提供，本插件自 0.1.6 起就不再注册围栏，只剩死代码。
- 删除 `showcardEnabled`、`cardMaxHeight` 两个兼容配置项，以及客户端写入的 `__DSH_HANA__` 调试标记。
- 客户端 `VERSION` 与包版本对齐；面板引导文案去掉「内联交互卡片」。
- 测试从 73 项精简到 66 项（卡片用例随代码移走），记忆 / 清理 / 同步用例全部通过。

## 0.1.8 — 自动编译真正生效(宿主 timer 服务 + 即时补跑 + 心跳)

### 修复

- **根因:插件沙箱里的原始 `setTimeout/setInterval` 不生效**。之前为绕开
  `cannot get property "timer" without inject` 改用了全局定时器,结果定时器根本不触发,
  只能手动点「立即整理记忆」。现在按 cordis 正确做法 **inject `timer` 服务并使用
  `ctx.setTimeout/ctx.setInterval`**(由宿主托管、随 fiber 销毁),定时器才真正运行。
- **启动即时补跑**:插件加载后立刻 `recover()` 一次(不等定时器),重启即整理既有会话。
- **轮询间隔 5 分钟 → 60 秒**(min 30s),配合事件驱动,不再长时间无动作。
- **触发口径改稳**:改为按「该会话未摘要消息数 ≥ 阈值」触发(不再依赖内存计数器),
  插件重载/漏事件也不会卡死。
- **心跳自检**:写入 `<数据目录>/ticker-heartbeat.json`(events / lastEventAt / lastTickAt /
  lastRecoverAt / enabled / health),可直接判断自动整理是否在跑。
- **`max-tokens` 不再算失败**:LLM 输出被上限截断时,已产出的文本仍可用于摘要/事实,
  不再抛 `compileToday: ... max-tokens`;同时上调 today/facts/summary 的输出上限,减少截断。

## 0.1.7 — S3 同步:删除传播 + 孤儿对象回收(prune)

对齐 restic/borg 的「增量对象 + 索引 + prune」思路(而非每次整包上传):
增量上传不变,新增删除/回收,避免云端 objects 无限累积。

### 新增

- **S3 客户端**:新增 `delete`(DELETE)与 `list`(ListObjectsV2,含分页与带查询的 SigV4 签名)。
- **push 自动回收**:一次 push 前后对比索引,把「被删文件 / 被改文件的旧版本」对应的
  `objects/{hash}` 直接删除(结果里返回 `pruned`)。删除失败不阻断,由定期 prune 兜底。
- **`prune()` 全量清理**:列出 `objects/` 下全部对象,删除未被当前 index 引用的孤儿,
  可一次性清掉历史遗留。设置面板「清理远端」按钮 → `POST /api/dsh-hana/sync/prune`。
- 界面同步卡片补充说明:push 后自动回收旧对象;「清理远端」清历史遗留。
- **网络重试**:S3 请求对网络异常与 5xx/429 做 3 次退避重试(操作均幂等),降低弱网/对象存储抖动失败率。
- 已对本机配置的真实 S3(Bitiful / MinIO 兼容)做端到端实测:put/get/head/list/delete 与
  push→pull→改版回收→删除传播→prune 全流程通过(临时对象已清理)。

### 说明

- 保留增量(CAS)而非“每版整包 ZIP”:整包快照虽简单、天然带删除,但每次全量上传、
  存储为 N 倍;本插件数据量小也可选,但增量+prune 更省。已按 prune 方案实现。
- 单测增至 70 项(新增 prune、改版回收、删除传播、带查询签名)。

## 0.1.6 — 调度器启动修复(timer 服务 + 注入)

### 修复

- **真正根因:timer 服务未注入**。`startMemoryTicker` 里访问 `c.setTimeout`/`c.setInterval`
  会触发 cordis 对 `timer` 服务的解析;插件没有 `inject: ['timer']` 时直接抛
  `cannot get property "timer" without inject`,导致调度器一创建就失败(设置面板显示
  “启动失败”)。现在**完全不碰 ctx 定时器,直接用全局 `setTimeout/setInterval`**
  (unref,插件卸载时由 dispose() 统一清理),不再依赖宿主 timer 服务。启动 5s 后先补跑
  一次 recover(补摘要 + 建立每日基线),之后每 5 分钟兜底。
- **调度器静默不启动**:之前把 `llm` 也放进 `ctx.inject(['agents','llm'])` 的依赖里。
  `llm` 服务在插件根作用域不一定可注入,导致该注入永不 resolve,调度器从不创建(设置面板
  显示“调度器尚未就绪”)。改为只注入 `agents`(已由 dsh-oil-ui 证明可注入),llm 在 tick 时
  用 `c.get('llm')` 取,取不到再退回任一 agent 的 `agent.ctx.get('llm')`。
- **会话来源双通道**:优先 `ctx.sessions.list()`(直接返回 Session[]),取不到再退回
  `ctx.agents.list()`(`agent.session`);覆盖不同宿主差异。
- **双保险启动**:新增 `tickerRef.ensure()`,设置面板加载 `/state` 或查询 `/ticker` 时若
  发现引擎为空会再补启动一次。
- **可自检**:调度器启动结果写入 `<数据目录>/ticker-status.json`,设置面板“运行状态”也会
  显示 resolved/error。若仍显示未就绪,直接看该文件即可定位原因。

## 0.1.5 — 经验库移植 + 会话抽取修复

对照 openhanako 的 `lib/tools/experience.ts`,把「经验库」真正接入本插件(此前只有存储与
设置面板,没有任何运行时工具,所以经验功能等于不存在)。

### 新增

- **经验工具**:`recall_experience`(无参返回分类索引,带 category 返回该分类条目)与
  `record_experience`(写入一句话经验并重建索引)。采用渐进式披露,与 Hana 一致。
- **经验索引注入系统提示**(order 901):注入「经验库使用规则 + 现有分类索引」,明确要求
  模型在开始具体任务前 recall、在被纠正/踩坑/找到有效做法时 record——即 Hana 的
  「自主整理经验」机制,不再依赖用户下命令。
- **运行状态卡片**:设置面板新增「运行状态」分区,展示调度器是否就绪、上次成功时间、
  连续失败/最近错误、经验分类数与事实数,并可一键刷新。
- 新增配置 `experienceEnabled`(默认开)、`experienceMaxChars`。

### 修复

- **会话抽取形状错误**:DSH 的 `user/message` 事件 `data` 就是 UserMessage 本体
  (`{role,content}`),旧代码统一读 `data.message` 导致**所有用户消息被丢弃**。现在
  同时兼容 `user/message`(data 即消息)与 `assistant/message`(data.message),并记录 time。
- **记忆事实口径对齐 Hana**:事实提炼只记用户画像与粗颗粒近况;「以后遇到类似任务怎么做」
  归经验库,不写进记忆事实。

自测增至 65 项,新增经验工具、真实事件形状、经验注入、ticker 状态等用例。

## 0.1.4 — 自动记忆调度修复与重写

对照 openhanako(memory-ticker)重写自动编译调度,并改用 DSH 原生架构适配
(session 事件 + cordis 定时器 + ctx 服务),不再依赖 Electron 式常驻托管。

### 修复

- **事件驱动,立即运行**:监听 DSH 的 `ctx.on('session/event')`,在 `turn/end`
  后按会话轮次触发滚动摘要;会话结束(`session/disposed`)补一次 final 摘要。
  不再只靠固定 5 分钟轮询,解决「像被动触发、不会主动整理」的观感。
- **读取会话事件改用公开 API**:`session.snapshotEvents()` 取代私有的懒缓存
  `eventsSnapshot`,避免读不到消息而从不摘要。
- **不再每 tick 全量重编**:只在「有新摘要 / 日期切换 / 手动」时才调用 compileToday,
  避免只要存在摘要就每 5 分钟调一次 LLM。
- **跨日顺序修复**:compileDaily 先于 compileToday(用昨天最终草稿),不再把新一天
  的内容写进昨天的日记。
- **每日进度持久化**:`state/daily-state.json` 记录逻辑日与断点,重启后跨日不再丢失,
  支持步骤续跑与首次运行基线。
- **启动补偿**:启动 15s 后对活跃会话补跑未摘要消息。
- 错误去重(同根因只记前 3 次)、subagent 会话过滤、并发保护。

### 新增

- 设置面板「立即整理记忆」按钮 + `POST /api/dsh-hana/compile`、`GET /api/dsh-hana/ticker`。
- 自动编译默认开启(provider/model 未配置时仍不会调用模型,默认开启安全)。
- **设置面板视觉重做,对齐「外观插件」dsh-appearance**:720 宽居中页面 + 卡片分区 +
  Row(左标签/说明、右控件)行式布局 + 宿主 `--dsw-alias-*` CSS 令牌;开关、下拉、
  数字、文本域、按钮统一到同一套控件;开关即时保存;修正 SecretKey 受控输入。
- **showcard 拆分**:`show_card`、`hana_card_guide`、`hana-card` 围栏渲染与卡片存储已迁移到独立插件
  `dsh-hana-cards`(名字「hana 卡片」);本插件不再注册 showcard,只保留记忆功能。
- 自测增至 52 项。

## 0.1.0 — 开发中

首个版本,移植 openhanako 的记忆与交互卡片。

### 新增

- 记忆:置顶记忆(pin/unpin)、四段汇编记忆(facts/today/week/longterm → memory.md)、
  事实库与 search_memory、memory_status。
- 记忆注入:系统提示尾部的「记忆使用规则 + 置顶记忆 + 长期记忆」。
- showcard:show_card / hana_card_guide 工具、服务端 HTML 包壳、卡片持久化,
  以及客户端 conversation.chat.markdown.fence 的 hana-card 渲染层。
- 自动编译(config 门控,默认关):会话滚动摘要 → 今日 → 每日 → 周装配 → 长期 → 事实。
- 统一设置面板(设置 → hana经验与记忆):记忆开关 / 自动编译 / provider·model / 阈值 / 置顶 / 汇编记忆 / 事实 / 经验。
- 宿主设置路由 /api/dsh-hana/*,同源 fetch;配置保存热更新,无需重启。
- 文件布局对齐 openhanako:memory/(含 pinned)、experience.md 索引 + experience/{分类}.md、cards/。
- 设置面板自动读取 DSH 已配置的 provider/model(下拉选择,无需手填)。
- S3 增量同步(参考思源笔记):哈希对象 + 索引,只传变化;推送/拉取/合并,冲突保留本地并另存远端副本。
- 自测:46 项 node --test,覆盖存储、装配、检索、工具形状、宿主装配与客户端 bundle。

### 已知限制

- 卡片渲染仅在浏览器侧的 fence 层实现,内部会话工具结果暂不内联。