# noname-dev-kit

> 无名杀（Noname）扩展开发套件：结构化知识库 + 静态门禁 + 锚点区块读写 + 骨架生成。
> 三种接入：**MCP server**（跨 agent）/ **DSH 插件**（最强）/ **CLI**（兜底）。

## 解决什么问题

| 现状 | 本套件 |
|---|---|
| 报错来了要人工翻 83KB 文档猜根因 | `triage` 直接给 Top-N 坑（含修复代码 + 引擎证据 + 正反例） |
| 改 2 万行大文件靠行号 + 字符串匹配 | 锚点区块：`read_block` 只读一个技能，`write_block` 只改一个区块 |
| 写坏了没保护 | 备份 + 静态校验 + 保真检查 + 防丢 ID，四道门禁 |
| 知识与引擎脱节 | `engine.lock` + evidence symbol 校验，引擎升级后自动标出过期知识 |
| 规则可能假阴性/假阳性 | 探针机制（ESLint 模型）：每条规则必须能区分正反例 |

## 安装

### DSH 插件（推荐）

```powershell
dsh plugin --profile desktop add noname-dev-kit
```

装完重启 DSH，新建会话选「无名杀开发模式」。

### MCP（Claude Code / zcode / qcoder / Cursor / 任何支持 MCP 的 agent）

```jsonc
{
  "mcpServers": {
    "noname-dev-kit": {
      "command": "node",
      "args": ["<包路径>/src/adapters/mcp/server.mjs", "--game-dir", "G:/game/noname/resources/app"]
    }
  }
}
```

### CLI

```bash
npm link            # 或直接 node src/adapters/cli/bin.mjs
noname-kit kb start --game-dir <游戏目录>
```

## 工具

| 工具 | 作用 |
|---|---|
| `noname_kb_start` | **会话入口**：症状路由表 + 引擎版本 + 铁律 |
| `noname_triage` | 报错/现象 → Top-N 坑 |
| `noname_kb_search` / `noname_kb_get` | 检索 / 按 ID 取条目 |
| `noname_kb_add` | 新增坑（强制探针） |
| `noname_kb_verify` / `noname_kb_probes` | 知识 vs 引擎一致性 / 探针自检 |
| `noname_validate` | 静态校验（10 条规则） |
| `noname_block_list` / `_read` / `_write` | 锚点区块读写 |
| `noname_scaffold` | 骨架：extension / skill / mode / mechanic |
| `noname_ext_list` | 列出扩展包 |

## 知识库

`kb/pitfalls/*.jsonl` 一行一条：

```jsonc
{
  "id": "P-ai-param-button",
  "title": "choosePlayerCard 的 ai 回调参数是 button 不是牌",
  "severity": "crash",
  "symptoms": ["Cannot read properties of undefined (reading '_modValue')"],
  "cause": "这三个 API 的 ai 由 ai.basic.chooseButton 消费，回调参数是 button",
  "fix": "回调签名用 (button) => get.value(button.link)",
  "evidence": [{ "file": "noname/library/element/content.js", "symbol": "choosePlayerCard" }],
  "probe": { "bad": "...", "good": "..." },
  "detector": "src/core/validate/rules/ai-param-type.js"
}
```

**作用域划分**（重要）：
- JSONL **只负责故障分诊库 + 机器探针库**，只生成《坑-清单.md》与《校验规则.md》
- 专题写法教程（印牌标准、选择环节、呈现规范等）仍以 Markdown 维护，在 `symptoms.json` 里挂载章节指针

## 校验规则（10 条）

| 规则 | 拦什么 |
|---|---|
| `R-ai-param-type` | AI 回调参数类型用反（button / card / target） |
| `R-ai2-guard` | ai2 在 `range[1]==0` 时被无参调用 |
| `R-backup-filterok` | 印牌 backup 缺 `filterOk` → 确认按钮消失 |
| `R-mod-return` | mod 回调 `return;` ≠ 放行 |
| `R-getparent-truthy` | `getParent` 未命中返回 `{}` 真值 |
| `R-filter-triggername` | 用 `event.name` 判时机名 |
| `R-trigger-logskill` | 触发技 content 手动 logSkill（双动画） |
| `R-cost-passthrough` | cost 自定义字段未装 `cost_data` |
| `R-esm-import` | ES Module 缺引擎 import |
| `R-fullwidth` | 代码区全角标点 |

**每条规则都有正反例探针**，`kb probes` 必须全过才算可用。

## 测试

```bash
node test/run-all.mjs
```

- `triage-acceptance` —— 10 个真实报错必须全部命中且排名 #1
- `validate-rules` —— 探针自检 + 11 类违规检出 + 干净代码零误报
- `blocks` —— 锚点读写 + 保真 + 加锚后仍能 `node --check`
- `mcp-smoke` —— MCP 协议握手 + 工具调用

## 边界（诚实说明）

- 静态校验**拦不住**运行时语义错误（时机错、规则理解错、呈现不对）——那一层靠知识库 + 人工核对
- `migrated: true` 的条目（从旧 Markdown 迁移）symptoms 由标题兜底，置信度低，triage 已降权
- 守卫**只拦已带锚点的文件**；`helpers.js` / `package.js` 等无锚点文件放行，避免逼着关守卫
- `step-compiler-scope` 需要 eslint-scope 做作用域分析，本套件未实现机器检查

## 许可

MIT
