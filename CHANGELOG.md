# Changelog

## 0.1.0 — 开发中

首个版本,移植 openhanako 的记忆与交互卡片。

### 新增

- 记忆:置顶记忆(pin/unpin)、四段汇编记忆(facts/today/week/longterm → memory.md)、
  事实库与 search_memory、memory_status。
- 记忆注入:系统提示尾部的「记忆使用规则 + 置顶记忆 + 长期记忆」。
- showcard:show_card / hana_card_guide 工具、服务端 HTML 包壳、卡片持久化,
  以及客户端 conversation.chat.markdown.fence 的 hana-card 渲染层。
- 自动编译(config 门控,默认关):会话滚动摘要 → 今日 → 每日 → 周装配 → 长期 → 事实。
- 统一设置面板(设置 → Hana 记忆与卡片):记忆开关 / 自动编译 / provider·model / 阈值 / 置顶 / 汇编记忆 / 事实 / 经验。
- 宿主设置路由 /api/dsh-hana/*,同源 fetch;配置保存热更新,无需重启。
- 文件布局对齐 openhanako:memory/(含 pinned)、experience.md 索引 + experience/{分类}.md、cards/。
- 设置面板自动读取 DSH 已配置的 provider/model(下拉选择,无需手填)。
- S3 增量同步(参考思源笔记):哈希对象 + 索引,只传变化;推送/拉取/合并,冲突保留本地并另存远端副本。
- 自测:46 项 node --test,覆盖存储、装配、检索、工具形状、宿主装配与客户端 bundle。

### 已知限制

- 卡片渲染仅在浏览器侧的 fence 层实现,内部会话工具结果暂不内联。