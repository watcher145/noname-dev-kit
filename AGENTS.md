# AGENTS.md — noname-dev-kit

> 本文件写给**在本仓库工作的 AI agent**。如果你在开发本套件本身，读这里。
> 如果你在**用**本套件开发无名杀扩展，读 `SKILL.md`。

## 这是什么

无名杀（Noname）扩展开发套件。三层架构：

```
L5 注入层  DSH preset persona │ MCP tool description │ AGENTS.md 路由
L4 适配层  adapters/dsh │ adapters/mcp │ adapters/cli
L3 写入层  锚点区块 + 备份 + 保真 + 防丢 ID
L2 校验层  10 条规则 + 14 个探针
L1 索引层  （原生索引按需从 game-dir 构建）
L0 知识层  kb/pitfalls/*.jsonl + kb/symptoms.json + engine.lock.json
```

**核心原则**：核心（`src/core/`）零 DSH 依赖；适配器只做传输与呈现，不含业务逻辑。

## 目录

| 路径 | 内容 |
|---|---|
| `kb/pitfalls/*.jsonl` | 坑库（一行一条）。**唯一事实来源**，MD 由它生成 |
| `kb/symptoms.json` | 症状 → 坑 ID 路由表 |
| `kb/engine.lock.json` | 引擎版本 + 证据文件 sha256（检测知识过期） |
| `src/core/kb/` | 加载 / schema / triage / verify |
| `src/core/validate/` | 代码掩码 + 规则 + 探针运行器 |
| `src/core/blocks/` | 锚点区块读写 + 保真 |
| `src/core/ops.js` | 操作层（三种适配器共用） |
| `src/adapters/` | dsh / mcp / cli |
| `tools/migrate-pitfalls.mjs` | 从旧 Markdown 迁移 |

## 铁律

1. **知识即数据**：改知识只改 `kb/*.jsonl`，跑 `kb build` 生成 MD。**禁止手写 MD**。
2. **有 detector 必须有 probe**：机器检查没有正反例等于没验证（自检指南记录过 4 条「满足全部标准却全错」的规则）。
3. **evidence 用 symbol 不用行号**：行号会漂移，符号名稳定且可自动校验。
4. **改动后必须跑**：`node test/run-all.mjs`（含 triage 验收 + 探针自检 + 区块 + MCP 冒烟）。
5. **守卫只拦已带锚点的文件**：无锚点文件（helpers.js / package.js 等）放行，避免逼着关守卫。

## 常用命令

```bash
node test/run-all.mjs                          # 全部测试
node src/adapters/cli/bin.mjs kb start          # 会话入口
node src/adapters/cli/bin.mjs kb triage "<报错>"
node src/adapters/cli/bin.mjs kb probes         # 探针自检
node src/adapters/cli/bin.mjs kb build          # JSONL → MD
node src/adapters/cli/bin.mjs kb verify         # 知识 vs 引擎一致性
node src/adapters/cli/bin.mjs kb lock --game-dir DIR   # 生成 engine.lock
node src/adapters/cli/bin.mjs validate <路径>
node src/adapters/cli/bin.mjs block list <文件>
```

## 加一条新坑

```jsonc
// kb/pitfalls/xx-topic.jsonl（一行一条）
{
  "id": "P-xxx",                    // 永不复用
  "title": "一句话说清",
  "severity": "crash|logic|present|perf|info",
  "symptoms": ["报错文本片段", "现象描述"],   // triage 靠它命中，必填
  "cause": "根因（引擎为什么这样）",
  "fix": "怎么改",
  "evidence": [{ "file": "noname/...", "symbol": "函数名", "line": 123 }],
  "probe": { "bad": "反例代码", "good": "正例代码" },  // 有 detector 时必填
  "detector": "src/core/validate/rules/xxx.js",
  "tags": ["..."]
}
```

加完跑 `kb probes` 确认探针能区分正反例。

## 加一条校验规则

1. 在 `src/core/validate/rules/` 写模块，导出 `check(code, file)` 与 `meta`
2. **必须导出 `probe`**（bad + good）
3. 注册进 `src/core/validate/index.js` 的 `RULES`
4. 跑 `node test/run-all.mjs` 确认探针通过

判定铁律：**只做二值可复现的判定**。「该不该挂 mark 图」这类需要人判断的不进脚本。

## 边界（诚实）

- 静态校验拦不住运行时语义错误（时机错、规则理解错、呈现不对）
- `migrated: true` 的条目 symptoms 由标题兜底，置信度低，triage 已降权
- `step-compiler-scope` 需要 eslint-scope 做作用域分析，本套件未实现机器检查
