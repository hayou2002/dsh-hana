![hana 经验与记忆：分层长期记忆 + 经验库，数据留在本机](assets/readme/hero.svg)

# dsh-hana · hana经验与记忆

给 [DeepSeek Harness](https://github.com/deepseek-ai)（DSH）补上一套**会自己整理**的分层长期记忆与经验库，移植自 [OpenHanako（hana）](https://github.com/liliMozi/openhanako)。

模型在对话里自觉 `recall_experience` / `record_experience`；对话结束后由会话事件驱动增量编译；所有数据都以 Markdown / JSON 落在本机 `~/.dsh/hana/`，不依赖云端。

## 两个设置面板

| 面板 | 内容 |
| --- | --- |
| **设置 → hana经验与记忆** | 置顶、编译记忆、事实、经验库四栏；记忆 / 经验总开关，自动编译的 provider 与模型，轮询间隔，注入字符上限；S3 同步的推 / 拉 / 合并 |
| **设置 → 存储与清理** | 归档会话列表（恢复 / 批量删除）、过程记录占用、保留期限与自动清理阈值；破坏性操作一律先移入本机回收站 |

## 工具

| 工具 | 用途 |
| --- | --- |
| `pin_memory` / `unpin_memory` | 写入或移除「置顶记忆」，置顶内容常驻上下文 |
| `search_memory` | 检索长期事实库（关键词、标签、日期范围） |
| `memory_status` | 查看置顶条数、事实条数、是否已有编译记忆 |
| `recall_experience` | 取经验库索引，或按分类取具体条目（渐进式披露） |
| `record_experience` | 把一句话经验写入分类并重建索引 |

这两个经验工具就是 Hana 的「自主整理」机制：不需要用户下命令，由模型在开始任务前 recall、在被纠正或踩坑后 record。

## 记忆分层

```text
~/.dsh/hana/
  memory/
    memory.md          编译后的记忆段（注入系统提示）
    facts.md           重要事实
    today.md           今天
    week.md            本周早些时候
    longterm.md        长期情况
    daily/{date}.md    每日流水（默认保留 6 天）
    summaries/{id}.json 会话摘要
    pinned.md / pinned-memory.json
  experience.md        经验库索引（自动生成）
  experience/{category}.md
  sync/                S3 同步状态
  config.json          本插件配置
  cleanup.config.json  存储与清理配置
```

分层与文件名刻意对齐 Hana 的目录组织，方便从 Hana 迁移或在两边读同一份数据。

## 自动整理

- **事件驱动为主**：监听会话事件（`turn/end`），按「该会话未摘要消息数 ≥ 阈值」触发，插件重载或漏事件都不会卡死。
- **定时器兜底**：注入 cordis 的 `timer` 服务，用 `ctx.setTimeout / ctx.setInterval`（随插件 fiber 销毁）；插件沙箱里的原生定时器不生效，这是之前踩过的坑。
- **心跳自检**：写入 `ticker-heartbeat.json`（events / lastEventAt / lastTickAt / lastRecoverAt / health）与 `ticker-status.json`，自动整理到底跑没跑一眼可见。
- **立即整理**：面板上的按钮直接触发一次 tick，用于验证或临时补跑。

自动编译只在显式配置了 `provider` / `model` 时才调用模型；没配置就只做本机侧整理，不会偷偷花额度。

## S3 增量同步（可选）

对齐 restic / borg 的思路，而不是每版整包上传：

- **内容寻址对象**：文件按哈希存 `objects/{hash}`，只传变化的部分，索引单独维护。
- **push / pull / merge**：面板里直接操作；pull 与 merge 按修改时间合并。
- **旧版本与孤儿回收**：push 前后对比索引，删掉被改文件的旧对象；「清理远端」按当前索引全量 prune。

配置（endpoint / bucket / 凭据）只在本机面板里填写与保存。

## 安装

面向 DSH **桌面版**。桌面 profile 由 Electron 应用独占管理，CLI 的 `dsh plugin --profile desktop ...` 会被拒绝，用下面任一种方式接入：

1. **插件页（推荐）**：侧栏「插件」→ 安装本地插件，选择本仓库目录，重启 DSH。
2. **profile 清单**：在 `%USERPROFILE%\.dsh\profiles\desktop\package.json` 的 `dependencies` 加 `"dsh-hana": "link:<本目录>"`，把 `"dsh-hana"` 加进 `dsh.profile.bundles`，在 profile 目录执行 `pnpm install`，重启 DSH。

安装后在「设置」里出现 **hana经验与记忆** 与 **存储与清理** 两个分区。

## 配置

配置以 Loader 行 config 传入，也可由面板写入 `config.json` 热更新：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `memoryEnabled` | `true` | 记忆总开关 |
| `experienceEnabled` | `true` | 经验库总开关 |
| `autoCompile` | `true` | 自动编译；未配置 provider / model 时不会调用模型 |
| `provider` / `model` | 空 | 编译用模型 |
| `turnsPerSummary` | `10` | 每多少轮触发一次会话摘要 |
| `tickIntervalSeconds` | `60` | 兜底轮询间隔 |
| `dailyWindowDays` | `6` | 每日流水保留天数 |
| `maxMemoryChars` | `8000` | 注入系统提示的记忆段上限 |
| `experienceMaxChars` | `4000` | 注入系统提示的经验索引上限 |

## 与 dsh-hana-cards 的关系

卡片能力已拆到独立插件 [dsh-hana-cards](https://github.com/hayou2002/dsh-hana-cards)（`show_card` / `hana_card_guide` / 配方库 / 卡片中心）。本插件不再注册 showcard，两个插件可同时安装、互不冲突。

## 开发

```sh
node --test test/verify.mjs test/cleanup.test.mjs
```

- Host 半 `lib/index.js` → `lib/host.js`：工具注册、系统提示注入、设置路由、调度器。
- 浏览器半 `lib/client.js`：两个 `settings.section` 面板（`dsh-hana` / `dsh-cleanup`）。
- 不依赖 DSH 私有包：工具与路由都用公开契约（`ctx.tools.register`、`ctx.systemPrompt.section`、`ctx.webServer.register`）。

## License

MIT
