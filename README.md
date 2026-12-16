# noname-dev-kit

> 无名杀（Noname / 三国杀开源引擎）AI 辅助扩展开发套件：**L0-A 原生位图知识图谱 + L0-B 扩展模糊检索与质量评级 + 底层引擎 AST 直查 + 锚点局部写回与静态门禁**。
> 同一套核心内核（`src/core/ops.js`）同时适配 **DeepSeek Harness (DSH) 插件**、**标准 MCP Server**、**命令行 CLI（`noname-kit`）** 与 **Node ESM 库**。

---

## 一、这个插件是干什么的？

AI 写或改无名杀武将技能、自定义卡牌时，最常见的问题有三类：
1. **脱离引擎与原生范例凭空猜**：时机名乱写（`phaseEndAfter`）、`damage(target, 1)` 伤害方向写反、`chooseCard` 当弃牌用、`filterOk` 传参错、`zhuanhuanji` 标记图标没用 `"☯"`、改 `effectCount` 漏掉排除无懈可击。
2. **改大文件易误伤无关代码**：无名杀扩展单文件常达一两万行，直接全量改写或行号匹配极易删漏技能、误删注释或破坏邻近属性。
3. **抄第三方扩展代码易踩耦合坑**：不同群友/大型扩展质量差异大，直接照搬往往引入 `lib.element.player` 原型污染、`"step 0"` 遗产写法、`filter` 副作用或私有全局变量。

`noname-dev-kit` 把**查什么、怎么写、写进哪、怎么防错**收拢成一条标准化开发闭环：写新技能前先一键产出设计简报，写时走局部 AST 锚点读写与 12 道规则门禁，报错时按症状直接分诊定位，发现新经验可沉淀回知识库。

---

## 二、核心原理与架构

套件围绕三层知识架构和一层安全工程保护运转：

### 1. L0-A 原生知识图谱（`kb/native/` + `tools/build-native-kb.mjs`）
- **AST 全量解析**：直接用 `acorn` 解析游戏本体 `character/*.js`、`mode/*.js`、`card/*.js`、`noname/library/skill.js` 与 `zhanfa.js`，提取 **10,473** 条原生技能（含 179 条变量绑定型 `dynamicTranslate`、2,947 条 `ai`、149 条 `hiddenCard`、1,671 条 `intro`）与 **511** 张原生卡牌。
- **`Uint32Array` 位图交集**：为 **453** 个要素（Tier-1 高频泛用 62 个 + Tier-2 专有机制 391 个，含触发时机、`mod`、`ai`、呈现与机制标签）建立紧凑整数位图，支持在 **1ms 内**做多元素按位交集，直接筛出最贴合的原生基准技能、高频共现元素与关联陷阱。
- **七大核心规范模块**：
  - `elements.jsonl` + `bitmaps.json` + `universal-matrix.json`：原生技能要素图谱与 Tier-1 泛用矩阵
  - `ai-patterns.jsonl`：触发 / 主动 / 响应 / 战斗四大 AI 流水线与 `CacheContext` 纯函数规则
  - `presentation.jsonl`（11 条）：描述字段 → 呈现载体映射（两态 `"☯"` 与红蓝标色、三态及以上 `$zhuanhuanji` + `markcount` 止转、手牌上限/攻击范围 `markimage`、禁用自动灰显、`line`/`skillAnimation`/牌面标签/明置与武将牌上可见性）
  - `choice-patterns.jsonl`（11 条）：`.forResult()` 契约、`targetprompt` vs `targetprompt2`、`chooseControl` 与 `choiceList`、`ui.selected` 必关缓存（`complexCard`/`complexTarget`）、`cost` 自触发防重入、`chooseCardTarget` 单对象陷阱、`sortBySeat()` 排序、`chooseCardOL` 与 `processAI`
  - `cards.jsonl` + `guides/card-authoring.json`：**卡牌制作与流程**（自定义卡 `fullimage`/`cardPrompt`/`destroy`/`skills` 与卡牌 ID 分离；以及不改本体 `card/` 的原生牌流程改写三模式）
  - `guides/modify-and-lifecycle.json`：存量修改、禁启用恢复、临时技能清理原则
  - `kb/pitfalls/*.jsonl`：按 `applies.elements` / `applies.api` 双向挂接元素的报错分诊与探针库

### 2. L0-B 扩展模糊检索、A/B/C 质量评级与蓝图库（`src/core/search/` + `kb/blueprints/`）
- **多源模糊检索（BM25 + 牌名隔离）**：同时索引原生 `character/`、所有扩展 `extension/` 与原生 `card/`（实测约 1.45 万条），支持同义概念簇（如「额外结算」↔ `effectCount`）与 CJK 2-gram + 驼峰/下划线拆分，并对 `【牌名】` 做隔离精确加分，禁止跨锦囊误扩展。首次扫描后将精简索引写入 `~/.noname-dev-kit/cache/`（按文件 `mtimeMs+size` 校验，懒加载命中源码片段，热启动 < 1s）。
- **扩展代码 A/B/C 可移植性评分**：自动扫描扩展片段中的高危模式（`prototype_override`、`filter_side_effect`、`window_global`、`legacy_step_string`、`deprecated_font_tag`）与外部依赖（`externalDeps`），按「当前开发扩展 > 原生 > 原生卡 > A 级扩展 > B 级扩展 > C 级扩展」排序。
- **场景蓝图与制卡脚手架**：原生找不到时提供防重叠 UI 面板（`table/td` 隔离 `layout.css` 与十周年 UI）、自定义卡牌、原生卡牌包装与从零搭建协议四类蓝图；`noname_scaffold` 支持生成 `extension` / `character` / `skill` / `card` / `mode` / `mechanic` 骨架。

### 3. 底层引擎源码 AST 直查（`src/core/engine/lookup.js`）
- 直接用 `acorn` 对游戏本体 `noname/library/element/{content,player,card,gameEvent}.js` 与 `noname/{get,game}/index.js` 建 **1,309** 个符号索引（含 `Content` 多步事件数组如 `useCard` / `lose` / `damage`）。
- 调用 `noname_engine_lookup`（如 `content:useCard`、`player:damage`、`get:itemtype`）即可精确返回源码行号、函数签名、内部写入的 `event.*`/`next.*`/`trigger.*` 字段列表与切片代码，替代易过时的纯文本引擎手册。

### 4. 锚点安全读写与四道写入门禁（`src/core/blocks/` + `src/core/validate/`）
- **局部读写**：通过 `//#noname-kit-begin kind:id` ... `//#noname-kit-end` 对大文件按单个技能/卡牌/武将读写；对尚无锚点的旧文件支持 **AST 虚拟只读**，并在首次写回时自动按需加锚。
- **四道防线**（任一不过即拒写）：
  1. **外部自动备份**：写前自动备份到 `~/.noname-dev-kit/backups/<sha1>/`（支持 `noname_block_rollback` 一键回滚）
  2. **语法与静态规则门禁**：`acorn` 语法解析 + **12 条**带正反探针的静态规则校验（支持只检本次修改的单个 `block`，跳过旧文件噪音）
  3. **区块外保真检查**：核对未授权代码与相邻锚点未被误改或嵌套破坏
  4. **防意外删 ID**：未在 `declaredDeletes` 显式声明时禁止丢失已有技能/属性 ID

---

## 三、支持适配什么？

| 维度 | 支持范围 | 说明 |
|---|---|---|
| **AI 编码端 / 运行时** | **DeepSeek Harness (DSH)** | 完整插件模式（注册 17 个工具 + 1 个写入守卫 + `noname-dev` Skill Preset），兼容 DSH `0.2.2-rc.5` ~ `0.3.0-rc.2` |
| **通用 Agent (MCP)** | Claude Code、Cursor、Windsurf、Antigravity、zcode、qcoder 等 | 通过标准 stdio MCP Server（`src/adapters/mcp/server.mjs`）暴露全部 17 个工具与只读知识资源 |
| **命令行与脚本** | 任意终端 / 自动化脚本 | 全局或本地运行 `noname-kit` CLI（`src/adapters/cli/bin.mjs`） |
| **Node.js API** | ESM 项目（`node >= 20`） | 可按 `noname-dev-kit/core` 导入知识库、检索引擎、区块读写与规则校验函数 |
| **无名杀本体版本** | 本地部署目录（含 `character/`、`card/`、`mode/`、`noname/`、`extension/`） | 当前仓库随附基线基于 `noname 1.11.x`（`engine.lock.json` 锁定 30 个核心引擎文件）；本体升级后运行构建脚本即可刷新图谱 |

---

## 四、安装方法

> 前置要求：**Node.js >= 20.0.0**，克隆后先在包根目录执行 `npm install` 安装唯一运行依赖 `acorn`。

### 方式 1：DSH 插件（推荐，带写文件守卫）

```powershell
# 从本地仓库路径关联安装（或在 DSH 插件目录添加）
dsh plugin --profile desktop add G:/noname-dev-kit
```

安装后在 DSH 新建或切换会话使用包含 `noname-dev` 的配置即可启用全部 17 个工具与锚点文件写入守卫。若需临时允许直接整文件编辑带锚点源码，可设置环境变量 `NONAME_KIT_GUARD=off`。

### 方式 2：MCP Server（跨 Agent 通用）

在客户端的 MCP 配置中添加：

```jsonc
{
  "mcpServers": {
    "noname-dev-kit": {
      "command": "node",
      "args": [
        "G:/noname-dev-kit/src/adapters/mcp/server.mjs",
        "--game-dir",
        "G:/game/noname/resources/app"
      ]
    }
  }
}
```

也可不传 `--game-dir`，改用环境变量 `NONAME_DIR=G:/game/noname/resources/app`（工具会在运行目录及常见本地路径间自动探测）。

### 方式 3：CLI 命令行

```bash
cd G:/noname-dev-kit
npm install
npm link            # 注册全局命令 noname-kit；也可直接 node src/adapters/cli/bin.mjs
```

可设置环境变量避免每次重复传 `--game-dir`：

```powershell
$env:NONAME_DIR = "G:\game\noname\resources\app"
noname-kit kb start
```

---

## 五、日常使用工作流与全部命令

### 典型开发闭环

1. **开局建档**：`noname_kb_start`（获取引擎版本锁定概况、扩展列表与核心开发铁律）
2. **设计勘察（写新技能 / 自定义卡 / 重构前必调）**：`noname_design_skill("<完整中文描述>")`
   - 一次返回：L0-A 位图交集原生基准技能 + 双向关联陷阱 + AI / 呈现 / 选择规范 + 原卡信息 + L0-B 扩展模糊参考（含 A/B/C 评级）与匹配蓝图
3. **深入查源码**：
   - `noname_search_reference`：按描述/ID/牌名模糊查找原生、扩展或 `card/` 源码片段
   - `noname_engine_lookup`：直查引擎 `content:useCard`、`player:damage`、`player:chooseUseTarget`、`get:itemtype` 等实现与写入字段
4. **生成骨架与局部写回**：
   - `noname_scaffold`：生成 `character` / `card` / `skill` / `extension` / `mode` / `mechanic` 骨架
   - `noname_block_read` → `noname_block_write`（失败自动拒写，可 `noname_block_rollback` 回滚）
5. **校验与排错沉淀**：
   - `noname_validate`：按文件、目录或单个 `--block skill:xxx` 做静态检查
   - `noname_triage`：根据报错堆栈或异常现象匹配坑与修复代码
   - `noname_kb_add`：将新总结的高频坑（附 `probe` 正反例与 `applies.elements`）入库

### CLI 常用命令速查

```bash
# 1. 设计勘察与搜索
noname-kit design "转换技，阳：手牌数相等造成伤害后摸两张牌；阴：装备数相等用牌后移动其场上牌" --ext 群友设计
noname-kit search "推心置腹 额外交给" --top 5
noname-kit engine "content:useCard" --top 1 --max-lines 30

# 2. 骨架生成（武将 / 卡牌 / 技能）
noname-kit scaffold card --id dabai --prefix qunyou_ --title "白" --fullimage --destroy discardPile
noname-kit scaffold character --id zhanggui --prefix xiaobai_ --name "小白张轨"

# 3. 区块读写、回滚与静态校验
noname-kit block list extension/群友设计/src/skill/xiaobai.js
noname-kit block read extension/群友设计/src/skill/xiaobai.js skill:xiaobai_kuangwei
noname-kit validate extension/群友设计/src/skill/xiaobai.js --block skill:xiaobai_kuangwei

# 4. 知识库与引擎刷新（本体更新后执行）
node tools/build-native-kb.mjs G:/game/noname/resources/app
noname-kit kb lock --game-dir G:/game/noname/resources/app
noname-kit kb verify --game-dir G:/game/noname/resources/app
noname-kit kb triage "Cannot read properties of undefined (reading 'ai')"
noname-kit kb probes
```

### 全量 17 个工具列表（MCP / DSH 共用）

| 工具名 | 用途 |
|---|---|
| `noname_kb_start` | 会话入口：引擎锁定概况、症状路由、铁律与扩展列表 |
| `noname_design_skill` | 一站式设计简报：L0-A 位图交集 + AI/呈现/选择规范 + 关联陷阱 + L0-B 扩展质量参考与蓝图 |
| `noname_search_reference` | 多源（`native` / `extension` / `card`）BM25 + 牌名隔离模糊检索与扩展 A/B/C 评级 |
| `noname_engine_lookup` | 底层 `noname/` 源码 AST 直查（方法签名、精准行号、`event/next` 写入字段） |
| `noname_triage` | 报错堆栈或故障症状 → Top-N 坑条目与修复方案 |
| `noname_kb_search` / `noname_kb_get` | 检索或按 ID 读取坑/规则条目 |
| `noname_kb_add` | 新增结构化坑条目（强制正反例探针，自动校验探针有效性） |
| `noname_kb_verify` / `noname_kb_probes` | 校验知识库与 `engine.lock` 一致性 / 运行全规则探针自检 |
| `noname_validate` | 代码字符串、文件、目录或单个 `block` 的语法与规则静态门禁 |
| `noname_block_list` / `_read` / `_write` / `_rollback` | 锚点区块列表 / 局部（或 AST 虚拟）读取 / 四道门禁写回 / 回滚 |
| `noname_scaffold` | 生成 `extension` / `character` / `skill` / `card` / `mode` / `mechanic` 骨架 |
| `noname_ext_list` | 列出游戏目录 `extension/` 下的扩展包 |

---

## 六、静态校验规则（12 条，均带正反例探针）

| 规则 ID | 拦截问题 |
|---|---|
| `R-ai-param-type` | AI 回调参数类型错用（`choosePlayerCard`/`chooseButton` 用 `button.link`，`chooseTarget` 禁 `.link`） |
| `R-ai2-guard` | `chooseToUse` / `chooseToRespond` 的 `ai2` 在 `range[1]==0` 时未防无参调用 |
| `R-backup-filterok` | 印牌 `backup` 缺 `filterOk: () => true` 导致确认按钮消失 |
| `R-mod-return` | `mod` 回调空 `return;` 误断后续修正 |
| `R-getparent-truthy` | `getParent("xxx")` 未命中返回 `{}` 恒为真值陷阱 |
| `R-filter-triggername` | `filter` 中误用 `event.name` 判触发时机名 |
| `R-trigger-logskill` | 触发技 `content` 手动重复调用 `logSkill` 导致双播动画 |
| `R-cost-passthrough` | `cost` 写自定义字段到顶层而非 `cost_data` 导致 `content` 读不到 |
| `R-esm-import` | 扩展 ES module 遗漏 `import { lib, game, ui, get, ai, _status } from "noname"` |
| `R-fullwidth` | 代码语法区误用全角标点 |
| `R-effect-count-filter` | 增减 `effectCount` 额外结算未排除【无懈可击】或非法牌型 |
| `R-translate-style` | 翻译条目中技能名未用 `${get.poptip("id")}`、引号或格式不规范 |

---

## 七、测试与边界说明

### 运行测试

```bash
npm test
# 或 node test/run-all.mjs
```

共包含 7 个测试套件：
- `triage-acceptance.mjs`（10 项真实报错分诊排名 #1 验证）
- `validate-rules.mjs`（12 条规则 16 个探针与违规检出验证）
- `blocks.mjs`（31 项锚点读写、AST 虚拟只读、尾锚点插入与保真校验）
- `search.mjs`（同义概念簇、牌名隔离、扩展 A/B/C 质量打分、磁盘缓存与真实语料回归）
- `l0-l1-engine.mjs`（L0-A 位图交集、`scaffold("card")`、L0-B 蓝图路由、`engineLookup` 实库验证、`designSkill` 路由）
- `dsh-plugin.mjs`（19 项 DSH 插件注册与窄范围守卫逻辑测试）
- `mcp-smoke.mjs`（16 项 MCP 协议握手、资源与工具调用测试）

### 诚实边界说明

- 静态校验不能代替实际对局测试：复杂跨回合语义、卡牌流程衔接与视觉呈现仍需配合 `noname_design_skill` + `noname_engine_lookup` 后进游戏实测。
- `kb/pitfalls/99-legacy.jsonl` 中标为 `migrated: true` 的 103 条历史条目主要靠标题做分诊兜底，尚未全部人工补齐 `applies.elements` 图谱关联。
- DSH 守卫仅拦截**已带锚点**的扩展源码直接写入，保留对 `helpers.js` / `package.js` 等辅助文件的常规编辑自由。
- 极端冷门或强模式定制接口（如 `chooseToDebate` / `discoverCard`）未单列长篇指南，建议直接用 `noname_engine_lookup` 查看本体实现。

## 许可

MIT
