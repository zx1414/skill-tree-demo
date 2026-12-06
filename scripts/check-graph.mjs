#!/usr/bin/env node
/**
 * 课程图谱数据自检。
 *
 * 用法：node scripts/check-graph.mjs（在任意目录执行均可，路径按脚本位置解析）
 * 退出码：0 全部通过；1 存在失败（含模块加载失败）。
 * 依赖：无。仅使用 Node 内置 ESM。
 *
 * 设计说明：脚本以动态 import 加载数据模块并逐项校验，因此当 courses.js 或
 * learning-catalog.js 正处于编辑中途（语法错误、导出缺失、字段写了一半）时，
 * 仍然会输出可读的失败原因，而不是抛出堆栈后直接退出。依赖某个模块或导出的
 * 检查会标注“跳过本项校验”，避免把数据缺失误报成“ok（0 项）”。
 */

const ALLOWED_STATUS = new Set(["seen", "assisted", "independent", "review", "unknown"]);
const ALLOWED_NEXT_STEP_STATUS = new Set([...ALLOWED_STATUS, "next"]);
const DETAIL_LIMIT = 8;

const isArray = Array.isArray;
const isText = value => typeof value === "string" && value.trim() !== "";
const show = value => (typeof value === "string" ? JSON.stringify(value) : String(value));
const asArray = value => (isArray(value) ? value : []);
const list = (items, limit = DETAIL_LIMIT) => {
  if (items.length <= limit) return items.join("；");
  return [...items.slice(0, limit), `…另有 ${items.length - limit} 处`].join("；");
};

const results = [];

function record(name, run) {
  const ctx = {
    count: 0,
    failures: [],
    inc(n = 1) {
      ctx.count += n;
    },
    fail(message) {
      ctx.failures.push(message);
    },
  };
  try {
    run(ctx);
  } catch (error) {
    ctx.failures.push(`检查过程抛出异常：${error && error.message ? error.message : String(error)}`);
  }
  results.push({ name, count: ctx.count, failures: ctx.failures });
}

function findCycle(ids, edges) {
  const state = new Map();
  const stack = [];
  const visit = id => {
    const current = state.get(id) ?? 0;
    if (current === 1) {
      const start = stack.indexOf(id);
      return [...stack.slice(start >= 0 ? start : 0), id];
    }
    if (current === 2) return null;
    state.set(id, 1);
    stack.push(id);
    for (const next of edges.get(id) ?? []) {
      const cycle = visit(next);
      if (cycle) return cycle;
    }
    stack.pop();
    state.set(id, 2);
    return null;
  };
  for (const id of ids) {
    const cycle = visit(id);
    if (cycle) return cycle;
  }
  return null;
}

// ---------------------------------------------------------------------------
// 1. 加载模块（动态导入，保留失败原因）
// ---------------------------------------------------------------------------

const MODULE_SPECS = [
  ["courses.js", "../courses.js"],
  ["learning-catalog.js", "../learning-catalog.js"],
  ["learning-model.js", "../learning-model.js"],
];

const modules = new Map();
const loadFailures = [];
/** 导出名 -> 所属文件，用于让依赖该导出的检查报告“跳过”而不是“ok（0 项）” */
const missingExports = new Map();
for (const [label, specifier] of MODULE_SPECS) {
  try {
    modules.set(label, await import(specifier));
  } catch (error) {
    loadFailures.push(`${label} 无法加载（文件可能仍在编辑中）：${error && error.message ? error.message : String(error)}`);
  }
}

const coursesMod = modules.get("courses.js") ?? {};
const catalogMod = modules.get("learning-catalog.js") ?? {};
const modelMod = modules.get("learning-model.js") ?? {};

record("模块导出与类型", ctx => {
  for (const message of loadFailures) ctx.fail(message);

  const expected = [
    ["courses.js", coursesMod, "array", ["courses", "tiers", "chapterPrerequisites", "foundationCourseIds"]],
    ["learning-catalog.js", catalogMod, "array", [
      "learningNodes", "nextSteps", "cardConnections", "extraCourses", "extraChapters",
    ]],
    ["learning-catalog.js", catalogMod, "object", ["chapterParents"]],
  ];
  for (const [label, mod, expectedType, names] of expected) {
    if (!modules.has(label)) continue; // 加载失败已在上面记录
    for (const name of names) {
      ctx.inc();
      const value = mod[name];
      if (value === undefined) {
        missingExports.set(name, label);
        ctx.fail(`${label} 缺少导出 ${name}`);
        continue;
      }
      const okType = expectedType === "array" ? isArray(value) : value !== null && typeof value === "object" && !isArray(value);
      if (!okType) {
        missingExports.set(name, label);
        ctx.fail(`${label} 的 ${name} 应为${expectedType === "array" ? "数组" : "对象"}，实际为 ${typeof value}`);
      }
    }
  }
  if (!modules.has("learning-model.js")) return;
  ctx.inc();
  if (typeof modelMod.createLearningModel !== "function") {
    ctx.fail("learning-model.js 未导出 createLearningModel 函数");
  }
});

// ---------------------------------------------------------------------------
// 2. 归一化数据（导出缺失时退化为空集合，避免后续检查崩溃）
// ---------------------------------------------------------------------------

const courseEntries = [];
for (const course of asArray(coursesMod.courses)) courseEntries.push({ course, source: "courses.js" });
for (const course of asArray(catalogMod.extraCourses)) courseEntries.push({ course, source: "learning-catalog.js extraCourses" });

const tiers = asArray(coursesMod.tiers);
const chapterPrerequisites = asArray(coursesMod.chapterPrerequisites);
const learningNodes = asArray(catalogMod.learningNodes);
const nextSteps = asArray(catalogMod.nextSteps);
const cardConnections = asArray(catalogMod.cardConnections);
const extraChapters = asArray(catalogMod.extraChapters);
const chapterParents = catalogMod.chapterParents && typeof catalogMod.chapterParents === "object"
  ? catalogMod.chapterParents
  : {};

const courseLabel = (course, source, index) => {
  if (course && isText(course.id)) return course.id;
  if (course && isText(course.title)) return `（${course.title}）`;
  return `（${source} 第 ${index + 1} 个课程，缺少 id）`;
};

const courseIds = new Set();
for (const { course } of courseEntries) {
  if (course && isText(course.id)) courseIds.add(course.id);
}

// 章节索引：章节 id = 课程 id:slug
const chapterIndex = new Map();
let chapterCount = 0;
const chapterDuplicates = [];
const chapterStructure = [];

for (const [index, { course, source }] of courseEntries.entries()) {
  const label = courseLabel(course, source, index);
  const chapters = course ? course.chapters : undefined;
  if (chapters !== undefined && !isArray(chapters)) {
    chapterStructure.push(`${source} 课程 ${label} 的 chapters 不是数组`);
    continue;
  }
  for (const entry of asArray(chapters)) {
    if (!isArray(entry) || !isText(entry[0])) {
      chapterStructure.push(`${source} 课程 ${label} 存在不合法的章节条目：${show(entry)}`);
      continue;
    }
    if (!isText(course.id)) {
      chapterStructure.push(`${source} 课程 ${label} 的章节 ${show(entry[0])} 无法拼出章节 id（课程缺少 id）`);
      continue;
    }
    chapterCount += 1;
    const id = `${course.id}:${entry[0]}`;
    const location = `${source} 课程 ${course.id} 的章节 ${entry[0]}`;
    if (chapterIndex.has(id)) {
      chapterDuplicates.push(`章节 id 重复：${id}（${chapterIndex.get(id).location} 与 ${location}）`);
      continue;
    }
    chapterIndex.set(id, {
      id, courseId: course.id, title: isText(entry[1]) ? entry[1] : entry[0], source, location,
    });
  }
}

for (const [index, chapter] of extraChapters.entries()) {
  if (!chapter || !isText(chapter.id)) {
    chapterStructure.push(`extraChapters 第 ${index + 1} 项缺少合法 id：${show(chapter)}`);
    continue;
  }
  chapterCount += 1;
  const location = `learning-catalog.js extraChapters 的 ${chapter.id}`;
  if (chapterIndex.has(chapter.id)) {
    chapterDuplicates.push(`章节 id 重复：${chapter.id}（${chapterIndex.get(chapter.id).location} 与 ${location}）`);
    continue;
  }
  chapterIndex.set(chapter.id, {
    id: chapter.id,
    courseId: isText(chapter.course) ? chapter.course : null,
    title: isText(chapter.title) ? chapter.title : chapter.id,
    source: "extraChapters",
    location,
  });
}

const topicEntries = [];
for (const node of learningNodes) topicEntries.push({ node, list: "learningNodes" });
for (const node of nextSteps) topicEntries.push({ node, list: "nextSteps" });

const nodeIds = new Set();
for (const { node } of topicEntries) {
  if (node && isText(node.id)) nodeIds.add(node.id);
}

const knownIds = new Set([...courseIds, ...chapterIndex.keys(), ...nodeIds]);

function requireFeeds(ctx, modulesNeeded, exportsNeeded = []) {
  let ok = true;
  for (const name of modulesNeeded) {
    if (modules.has(name)) continue;
    ok = false;
    const reason = loadFailures.find(message => message.startsWith(name)) ?? `${name} 未能加载`;
    ctx.fail(`跳过本项校验：${reason}`);
  }
  for (const name of exportsNeeded) {
    if (!missingExports.has(name)) continue;
    ok = false;
    ctx.fail(`跳过本项校验：${missingExports.get(name)} 未提供可用的 ${name}`);
  }
  return ok;
}

// ---------------------------------------------------------------------------
// 3. 课程层校验
// ---------------------------------------------------------------------------

record("课程 id 唯一", ctx => {
  if (!requireFeeds(ctx, ["courses.js", "learning-catalog.js"], ["courses", "extraCourses"])) return;
  const seen = new Map();
  for (const [index, { course, source }] of courseEntries.entries()) {
    ctx.inc();
    if (!course || !isText(course.id)) {
      ctx.fail(`${source} 第 ${index + 1} 个课程缺少合法 id`);
      continue;
    }
    const location = `${source} 第 ${index + 1} 个课程`;
    if (seen.has(course.id)) {
      ctx.fail(`课程 id 重复：${course.id}（${seen.get(course.id)} 与 ${location}）`);
      continue;
    }
    seen.set(course.id, location);
  }
});

record("章节 id 全局唯一", ctx => {
  if (!requireFeeds(ctx, ["courses.js", "learning-catalog.js"], ["courses", "extraCourses", "extraChapters"])) return;
  ctx.inc(chapterCount);
  for (const message of chapterStructure) ctx.fail(message);
  for (const message of chapterDuplicates) ctx.fail(message);
});

record("课程 tier 范围", ctx => {
  if (!requireFeeds(ctx, ["courses.js"], ["courses", "tiers"])) return;
  if (tiers.length === 0) {
    ctx.fail("tiers 为空，无法校验课程 tier（courses.js 的 tiers 是否仍在编辑中？）");
    return;
  }
  for (const [index, { course, source }] of courseEntries.entries()) {
    ctx.inc();
    const label = courseLabel(course, source, index);
    const tier = course ? course.tier : undefined;
    if (!Number.isInteger(tier) || tier < 0 || tier > tiers.length - 1) {
      ctx.fail(`课程 ${label} 的 tier 为 ${show(tier)}，应落在 0..${tiers.length - 1}`);
    }
  }
});

record("课程 requires 指向已定义课程", ctx => {
  if (!requireFeeds(ctx, ["courses.js", "learning-catalog.js"], ["courses", "extraCourses"])) return;
  for (const [index, { course, source }] of courseEntries.entries()) {
    const label = courseLabel(course, source, index);
    const requires = course ? course.requires : undefined;
    if (requires !== undefined && !isArray(requires)) {
      ctx.fail(`课程 ${label} 的 requires 不是数组`);
      continue;
    }
    for (const target of asArray(requires)) {
      ctx.inc();
      if (!isText(target)) {
        ctx.fail(`课程 ${label} 的 requires 含非法条目 ${show(target)}`);
      } else if (!courseIds.has(target)) {
        ctx.fail(`课程 ${label} 的先修课程 ${target} 不存在`);
      } else if (isText(course.id) && target === course.id) {
        ctx.fail(`课程 ${course.id} 的 requires 指向自身`);
      }
    }
  }
});

record("课程先修无环", ctx => {
  if (!requireFeeds(ctx, ["courses.js", "learning-catalog.js"], ["courses", "extraCourses"])) return;
  const edges = new Map([...courseIds].map(id => [id, []]));
  for (const { course } of courseEntries) {
    if (!course || !isText(course.id) || !edges.has(course.id)) continue;
    for (const target of asArray(course.requires)) {
      if (isText(target) && edges.has(target) && target !== course.id) {
        edges.get(course.id).push(target);
      }
    }
  }
  ctx.inc(edges.size);
  const cycle = findCycle([...courseIds], edges);
  if (cycle) ctx.fail(`课程先修出现环路：${cycle.join(" → ")}`);
});

// ---------------------------------------------------------------------------
// 4. 章节先修校验
// ---------------------------------------------------------------------------

record("chapterPrerequisites 条目合法", ctx => {
  if (!requireFeeds(ctx, ["courses.js"], ["chapterPrerequisites", "extraChapters"])) return;
  const seen = new Map();
  for (const [index, entry] of chapterPrerequisites.entries()) {
    ctx.inc();
    if (!isArray(entry) || entry.length < 2) {
      ctx.fail(`第 ${index + 1} 条先修关系格式应为 [前置章节, 后续章节]：${show(entry)}`);
      continue;
    }
    const [from, to] = entry;
    const at = `第 ${index + 1} 条先修关系 ${show(from)} → ${show(to)}`;
    if (!isText(from) || !isText(to)) {
      ctx.fail(`${at} 的端点不是字符串`);
      continue;
    }
    if (!chapterIndex.has(from)) ctx.fail(`${at} 的前置章节 ${from} 不存在`);
    if (!chapterIndex.has(to)) ctx.fail(`${at} 的后续章节 ${to} 不存在`);
    if (from === to) ctx.fail(`${at} 是自环（章节不能先修自己）`);
    if (seen.has(from + "→" + to)) {
      ctx.fail(`${at} 与前一条重复`);
    } else {
      seen.set(from + "→" + to, true);
    }
  }
});

record("章节先修无环", ctx => {
  if (!requireFeeds(ctx, ["courses.js"], ["chapterPrerequisites", "extraChapters"])) return;
  const edges = new Map([...chapterIndex.keys()].map(id => [id, []]));
  for (const entry of chapterPrerequisites) {
    if (!isArray(entry) || entry.length < 2) continue;
    const [from, to] = entry;
    if (!isText(from) || !isText(to) || from === to) continue;
    if (edges.has(from) && edges.has(to)) edges.get(from).push(to);
  }
  ctx.inc(edges.size);
  const cycle = findCycle([...chapterIndex.keys()], edges);
  if (cycle) ctx.fail(`章节先修出现环路：${cycle.join(" → ")}`);
});

// ---------------------------------------------------------------------------
// 5. 知识点 / 关系校验
// ---------------------------------------------------------------------------

record("学习节点 id 唯一", ctx => {
  if (!requireFeeds(ctx, ["learning-catalog.js"], ["learningNodes", "nextSteps"])) return;
  const seen = new Map();
  for (const [index, { node, list: listName }] of topicEntries.entries()) {
    ctx.inc();
    if (!node || !isText(node.id)) {
      ctx.fail(`${listName} 第 ${index + 1} 项缺少合法 id`);
      continue;
    }
    const location = `${listName} 第 ${index + 1} 项`;
    if (seen.has(node.id)) {
      ctx.fail(`节点 id 重复：${node.id}（${seen.get(node.id)} 与 ${location}）`);
      continue;
    }
    seen.set(node.id, location);
  }
});

record("学习节点 parent 可解析", ctx => {
  if (!requireFeeds(ctx, ["courses.js", "learning-catalog.js"], ["learningNodes", "nextSteps", "extraChapters"])) return;
  for (const [index, { node, list: listName }] of topicEntries.entries()) {
    ctx.inc();
    const label = node && isText(node.id) ? node.id : `${listName} 第 ${index + 1} 项`;
    if (!node) {
      ctx.fail(`${listName} 第 ${index + 1} 项不是对象`);
      continue;
    }
    if (node.parent === undefined) continue;
    if (!isText(node.parent)) {
      ctx.fail(`节点 ${label} 的 parent 不是字符串：${show(node.parent)}`);
      continue;
    }
    if (!knownIds.has(node.parent)) {
      ctx.fail(`节点 ${label} 的 parent ${node.parent} 既不是课程、章节，也不是已定义节点`);
    }
  }
});

record("requires 与关联端点可解析", ctx => {
  if (!requireFeeds(ctx, ["courses.js", "learning-catalog.js"], ["learningNodes", "nextSteps", "extraChapters"])) return;
  for (const [index, { node, list: listName }] of topicEntries.entries()) {
    const label = node && isText(node.id) ? node.id : `${listName} 第 ${index + 1} 项`;
    if (!node) continue;
    if (node.requires !== undefined && !isArray(node.requires)) {
      ctx.fail(`节点 ${label} 的 requires 不是数组`);
      continue;
    }
    for (const target of asArray(node.requires)) {
      ctx.inc();
      if (!isText(target)) {
        ctx.fail(`节点 ${label} 的 requires 含非法条目 ${show(target)}`);
      } else if (!knownIds.has(target)) {
        ctx.fail(`节点 ${label} 的先修 ${target} 无法解析为课程、章节或已定义节点`);
      } else if (isText(node.id) && target === node.id) {
        ctx.fail(`节点 ${node.id} 的 requires 指向自身`);
      }
    }
  }
});

record("知识点 status 取值合法", ctx => {
  if (!requireFeeds(ctx, ["learning-catalog.js"], ["learningNodes", "nextSteps"])) return;
  for (const [index, node] of learningNodes.entries()) {
    ctx.inc();
    if (!node) {
      ctx.fail(`learningNodes 第 ${index + 1} 项不是对象`);
      continue;
    }
    const label = isText(node.id) ? node.id : `learningNodes 第 ${index + 1} 项`;
    if (node.status === undefined) continue;
    if (!ALLOWED_STATUS.has(node.status)) {
      ctx.fail(`节点 ${label} 的 status ${show(node.status)} 不在允许集合 ${[...ALLOWED_STATUS].join("/")}`);
    }
  }
  for (const [index, node] of nextSteps.entries()) {
    ctx.inc();
    if (!node) {
      ctx.fail(`nextSteps 第 ${index + 1} 项不是对象`);
      continue;
    }
    const label = isText(node.id) ? node.id : `nextSteps 第 ${index + 1} 项`;
    if (node.status === undefined) continue;
    if (!ALLOWED_NEXT_STEP_STATUS.has(node.status)) {
      ctx.fail(`下一步节点 ${label} 的 status 取值非法：${show(node.status)}`);
    }
  }
});

record("cardConnections 端点可解析", ctx => {
  if (!requireFeeds(ctx, ["courses.js", "learning-catalog.js"], ["cardConnections", "extraChapters"])) return;
  for (const [index, entry] of cardConnections.entries()) {
    ctx.inc();
    if (!isArray(entry) || entry.length < 2) {
      ctx.fail(`第 ${index + 1} 条关系格式应为 [起点, 终点, 类型]：${show(entry)}`);
      continue;
    }
    const [from, to, kind] = entry;
    const at = `第 ${index + 1} 条关系 ${show(from)} → ${show(to)}`;
    if (!isText(from) || !isText(to)) {
      ctx.fail(`${at} 的端点不是字符串`);
      continue;
    }
    if (!knownIds.has(from)) ctx.fail(`${at} 的起点 ${from} 无法解析`);
    if (!knownIds.has(to)) ctx.fail(`${at} 的终点 ${to} 无法解析`);
    if (from === to) ctx.fail(`${at} 是自环`);
    if (kind !== undefined && !isText(kind)) ctx.fail(`${at} 的类型不是字符串：${show(kind)}`);
  }
});

record("额外章节与 chapterParents 可解析", ctx => {
  if (!requireFeeds(ctx, ["courses.js", "learning-catalog.js"], ["extraChapters", "chapterParents"])) return;
  for (const [index, chapter] of extraChapters.entries()) {
    ctx.inc();
    if (!chapter || !isText(chapter.id)) continue; // 已在章节检查中报告
    if (!isText(chapter.course)) {
      ctx.fail(`extraChapters ${chapter.id} 缺少 course 字段`);
    } else if (!courseIds.has(chapter.course)) {
      ctx.fail(`extraChapters ${chapter.id} 的 course ${chapter.course} 不是已定义课程`);
    }
  }
  for (const [id, parent] of Object.entries(chapterParents)) {
    ctx.inc();
    if (!knownIds.has(id)) {
      ctx.fail(`chapterParents 的键 ${id} 不是已定义的课程/章节/知识点`);
    }
    if (!isText(parent)) {
      ctx.fail(`chapterParents[${show(id)}] 的值不是字符串`);
    } else if (!knownIds.has(parent)) {
      ctx.fail(`chapterParents[${show(id)}] 的父节点 ${show(parent)} 无法解析`);
    }
  }
});

// ---------------------------------------------------------------------------
// 6. learning-model 构造校验
// ---------------------------------------------------------------------------

let model = null;
let modelError = null;
try {
  if (typeof modelMod.createLearningModel !== "function") {
    modelError = new Error("learning-model.js 未导出 createLearningModel");
  } else {
    model = modelMod.createLearningModel({}, {});
  }
} catch (error) {
  modelError = error;
}

const modelErrorText = modelError
  ? `${modelError && modelError.message ? modelError.message : String(modelError)}`
  : model === null || model === undefined
    ? "createLearningModel({}, {}) 没有返回模型对象"
    : null;

record("learning-model 可构造", ctx => {
  if (!requireFeeds(ctx, ["learning-model.js", "courses.js", "learning-catalog.js"], ["courses", "tiers", "learningNodes", "extraCourses"])) return;
  ctx.inc();
  if (modelErrorText) ctx.fail(`createLearningModel({}, {}) 抛出异常：${modelErrorText}`);
});

record("learning-model roots 数等于课程总数", ctx => {
  if (!requireFeeds(ctx, ["learning-model.js", "courses.js", "learning-catalog.js"], ["courses", "tiers", "learningNodes", "extraCourses"])) return;
  ctx.inc();
  if (modelErrorText) {
    ctx.fail(`无法构造模型：${modelErrorText}`);
    return;
  }
  const roots = asArray(model.roots);
  const expected = courseEntries.length;
  if (roots.length !== expected) {
    ctx.fail(`roots 数 ${roots.length} 与课程总数 ${expected} 不一致（extraCourses 需同时加入 foundationCourseIds 才会进入图谱）`);
  }
  const rootIds = new Set(roots.map(node => (node && node.id) || null));
  for (const { course, source } of courseEntries) {
    if (!course || !isText(course.id)) continue;
    if (!rootIds.has(course.id)) {
      ctx.fail(`课程 ${course.id}（${source}）没有出现在 roots 中`);
    }
  }
});

record("learning-model 每个节点都有颜色", ctx => {
  if (!requireFeeds(ctx, ["learning-model.js", "courses.js", "learning-catalog.js"], ["courses", "tiers", "learningNodes", "extraCourses"])) return;
  ctx.inc();
  if (modelErrorText) {
    ctx.fail(`无法构造模型：${modelErrorText}`);
    return;
  }
  const nodes = model.nodes instanceof Map ? model.nodes : new Map();
  if (nodes.size === 0) {
    ctx.fail("模型的 nodes 为空，课程数据可能未正确导出");
    return;
  }
  for (const id of nodes.keys()) {
    ctx.inc();
    const color = model.color(id);
    if (!isText(color)) ctx.fail(`节点 ${id} 没有配色（model.color 返回 ${show(color)}）`);
  }
});

// ---------------------------------------------------------------------------
// 7. 汇总输出
// ---------------------------------------------------------------------------

for (const { name, count, failures } of results) {
  if (failures.length) {
    console.log(`FAIL ${name}：${list(failures)}`);
  } else {
    console.log(`ok  ${name}（${count} 项）`);
  }
}

const failed = results.filter(result => result.failures.length).length;
const passed = results.length - failed;
console.log(`通过 ${passed} 项，失败 ${failed} 项`);
process.exitCode = failed > 0 ? 1 : 0;