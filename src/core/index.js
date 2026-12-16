/**
 * 核心 API 汇总导出（零 DSH 依赖，可被 MCP / CLI / DSH 插件共用）。
 */
export { loadKnowledgeBase, loadPitfalls, loadRules, loadSymptoms, loadEngineLock, getPitfall, getRule, KB_ROOT, PKG_ROOT } from "./kb/load.js";
export { triage, search, grams } from "./kb/triage.js";
export { verifyKnowledgeBase, buildEngineLock, symbolExists } from "./kb/verify.js";
export { PITFALL_SCHEMA, RULE_SCHEMA, SYMPTOM_SCHEMA, validateEntry, crossFieldChecks } from "./kb/schema.js";
export { buildDocs, renderPitfalls, renderRules } from "./kbgen/build.js";
export { RULES, RULES_BY_ID, validateCode, validateFile, validateDir, runRule, verifyProbes } from "./validate/index.js";
export { lostId } from "./validate/index.js";
export { collectDefinedIds, checkLostIds } from "./validate/rules/lost-id.js";
export { buildCodeMask, maskCode, maskComments, scanFullwidth, lineOf, lineText } from "./validate/code-mask.js";
export { listBlocks, readBlock, writeBlocks, checkFidelity, stripAnchors, writeFileWithBackup, readFileSafe, KINDS } from "./blocks/index.js";
export { loadNativeKb, clearNativeKbCache, extractElementsFromQuery, intersectElementBitmaps, getElementInfo, lookupNativeCard } from "./kb/native.js";
export { designSkill } from "./kb/design.js";
export { engineLookup, clearEngineLookupCache } from "./engine/lookup.js";
export { searchReference, clearSearchCache, scoreExtensionQuality } from "./search/index.js";
