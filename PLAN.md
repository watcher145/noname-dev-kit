# noname-dev-kit 知识图谱与检索系统实施计划（PLAN）

> 本文件作为跨上下文压缩/跨会话的持久化路线图，记录已确认的架构划分、数据结构与分阶段实施清单。

---

## 一、核心分层与定位（已确认）

| 层级 | 范围 | 定位 |
|---|---|---|
| **L0-A（原生标准知识图谱）** | **只含原生**（11,803 个技能 + `card/` 卡牌本体） | 「要素 → 原生标杆技能/卡牌 + AI + 呈现 + 关联高危坑」 |
| **L0-B（扩展模糊检索 & 新机制/卡牌工坊）** | 原生找不到 → 扩展库相似技能、新机制、自定义 UI、新卡牌制作、卡牌流程改写 | 「BM25 + 同义词扩展检索 + A/B/C 可用性评分 + 蓝图/脚手架 + 从头写协议」 |
| **本体源码直查（取代 L0-C）** | 游戏本体 `noname/` | 不重复维护散文式底层库；提供 `noname_engine_lookup` AST 精确抽取引擎源码切片 |

---

## 二、L0-A 的 7 大独立模块（补齐缺失维度）

1. **技能要素图谱（`kb/native/elements.jsonl` + 位图索引 `bitmaps`）**
   - 依赖补全 `native-atlas` 缺失抽取：**AI（3,786 条 `ai:` / 212 条 `hiddenCard`）、呈现（2,655 条 `intro` / 204 条 `dynamicTranslate` 变量回溯 / `gaintag` / `prompt`）、选择与生命周期（`filterCard`/`filterTarget`/`init`/`onremove`）、全量频次**。
   - **数据结构**：紧凑整数 ID 映射（`0..N-1`）+ 要素 `BitSet`（`Uint32Array`）支持微秒级交集（如 `出牌阶段限一次 ∩ 印牌 ∩ 无素材`），Tier-1 泛用要素只存「频次分布 + 3~5 个最简标杆 ID + 挂载坑」，Tier-2 细分要素保留完整关联。
2. **泛用元素决策矩阵（`kb/native/universal-matrix.json`）**
   - `trigger` 后缀语义表（`damage` vs `damageEnd` vs `damageAfter`）、选择 API 选型树、`usable`/`round`/`stat` 次数桶、`mod` 键契约表。
3. **AI 逻辑知识库（`kb/native/ai-patterns.jsonl`）**
   - 5 条 AI 流水线（触发技 `check/cost`、主动技 `order/result`、响应技 `respondSha/Shan/save + skillTagFilter`、可重复 `phaseUse` 防死循环、交互 AI 回调参数 `card/button/target` 契约），每条关联原生范本与探针。
4. **呈现与可视化知识库（`kb/native/presentation.jsonl`）**
   - `mark/markimage/markcount`、`dynamicTranslate`（同源原则）、`gaintag`（`visible_`/`eternal_`）、`addShownCards`、`addToExpansion`、二/三态转换技、翻译规范（`get.poptip` / 中文引号 / `subSkill` 不写 `_info`）。
5. **坑清单（`kb/pitfalls/*.jsonl` + `symptoms.json`）**
   - 保留 `triage` 报错分诊入口；同时通过 `applies.elements / apis` 与 L0-A 各要素节点双向挂载，查要素时顺带弹出对应高危坑及探针。
6. **卡牌制作与流程（`kb/native/cards.jsonl` + `kb/guides/card-authoring.json`）** *(已按用户要求纠正：含制卡 + 流程改写)*
   - **原生卡牌流程**：抽出 `card/*.js` 全部原生卡牌的 `type/subtype/enable/filterTarget/selectTarget/content/ai/notarget/multitarget`，标出关键子事件（如 `binglinchengxiax`、`tuixinzhifu`）。
   - **卡牌制作规范（参考 `extension/群友设计`「白」`xiaobai_dabai`、虚拟坐骑 `zhuoming_fangma` 等）**：
     - 基本/锦囊/延时/装备牌结构、`fullimage` + 动态 `image(card)` + `cardPrompt(card)`；
     - `destroy: "discardPile"` 与两段式 `card.destroyed = (c) => !!c._selfDestroyed` 防僵尸牌；
     - 牌名 ID 与伴随全局技能 ID 分离（如 `xiaobai_dabai` vs `xiaobai_dabai_skill`，避免 `lib.translate` 与“武将牌上技能”判定冲突）；
     - 牌堆注入（`list` / `game.createCard2` + `game.cardsGotoPile`）与卡牌 AI（`useful/value/order/result/tag/wuxie`）。
   - **卡牌流程改写三档**：① `vcard.storage` + 内层子技劫持（如 `threed_tuiji`）；② `init` 幂等包装 `lib.card[id].content`（如 `qunyou_yuanchou`）；③ `game.createEvent` 标准事件自建结算。
7. **技能修改与生命周期规范（`kb/guides/modify-and-lifecycle.json`）**
   - 「改关联≠删功能」核对清单、`chooseButton ↔ viewAs` 切换三同步、`disableSkill` 防断链（独立挂载不进 `group`）、`onremove` 清理、`forceDie` 死亡门槛、联机广播/可见性隔离。

---

## 三、L0-B 与检索优化设计

1. **搜索升级（`src/core/search/index.js`）**
   - **持久化磁盘缓存**（`~/.noname-dev-kit/cache/`，按目录 `mtime` 增量失效），把冷启动 10 秒压到 `< 200ms`。
   - **牌名与同义词隔离**：`【牌名】` 单独做精确强加权（`+30`），不把不同锦囊绑成同一个同义组；同义词簇专攻机制词。
   - **BM25 + BitSet + 源码分级（RRF 融合）**：`native` / 目标扩展 > `card` > 第三方扩展。
   - **扩展技能 A/B/C 自动可用性评分器**：
     - 扫描红旗信号（原型覆写 `lib.element.player.*`、`filter` 副作用、私有黑盒依赖如 `extFunction`、`"step 0"`、`window.` 未清理）自动标为 **C 级（只抄思路、禁抄代码）**；
     - 识别 `async` + `.forResult()` + `onremove` + 自包含度，给出 **A 级（可直接参考改写）** / **B 级（附依赖列表）**。
2. **UI & 新机制 & 卡牌制作蓝图（`kb/blueprints/`）**
   - 沉淀自定义面板防换皮踩坑模板（`<table>/<td>` 布局防 `layout.css` 三层绝对定位、`node._nointro = true` + `.popped.static` 弹窗兼容十周年 UI、Promise 化交互控件、幂等 CSS 注入）。
   - 新增 `noname_scaffold("card", ...)` 支持一键生成标准卡牌 + 卡牌翻译 + 伴随全局技能骨架。

---

## 四、分阶段执行清单（按顺序推进）

- [ ] **Stage 1：升级 `search/index.js`（立竿见影）**
  - 加入持久化磁盘缓存；
  - 拆出 `【牌名】` 精确匹配防串词；
  - 新增扩展技能 **A/B/C 质量与可移植性自动评分器** + 自由依赖清单；
  - 区分当前目标扩展与第三方扩展权重；补全单元测试。
- [ ] **Stage 2：增强 `native-atlas` 抽取器并构建 L0-A 核心索引**
  - 补抽 `ai`、`intro/dynamicTranslate(含变量引用)/gaintag/prompt`、`filterCard/Target/init/onremove`、`card/` 卡牌本体；
  - 构建整数 ID 映射 + `elements.jsonl` + BitSet 位图交集引擎 + 共现统计。
- [ ] **Stage 3：重组 L0-A 七大模块与 L0-B 蓝图库**
  - 编写 `universal-matrix.json`、`ai-patterns.jsonl`、`presentation.jsonl`、`cards.jsonl`、`card-authoring.json`、`modify-and-lifecycle.json`；
  - 完善坑清单对要素的双向挂载（消化 `99-legacy.jsonl` 高频条目）；
  - 补充 `kb/blueprints/`（自定义 UI / 新机制 / 卡牌制作）及 `noname_scaffold("card")`。
- [ ] **Stage 4：新增联合智能工具入口**
  - 实现 **`noname_engine_lookup`**（AST 直查 `noname/` 源码替代 L0-C）；
  - 实现 **`noname_design_skill`**（一次串联要素交集 + 原生标杆 + AI + 呈现 + 挂载坑 + L0-B 降级检索）；
  - 全量验收（MCP / DSH / CLI 三端对齐 + `node test/run-all.mjs` 全绿）。
