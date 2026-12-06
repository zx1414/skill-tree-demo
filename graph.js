import { tiers } from "./courses.js";
import { createLearningModel, statusLabels } from "./learning-model.js";
import { createMap, layoutMap } from "./map.js";

const chapterKey = "skill-tree-demo-chapter-mastery-v1";
const legacyKey = "skill-tree-demo-legacy-mastery-v1";
const storageNote = "当前展示示例课程。手动标记保存在当前浏览器。";

/* ------------------------------------------------------------------ 元素 */

const byId = id => document.getElementById(id);
const compact = matchMedia("(max-width: 980px)");
const viewport = byId("viewport");
const nodeLayer = byId("nodes");
const sidebar = byId("sidebar");
const sideContent = byId("side-content");
const sideFooter = byId("side-footer");
const sideLabel = byId("side-header-label");
const mapStatus = byId("map-status");
const backdrop = byId("backdrop");
const mapPanel = byId("map-panel");
const masthead = document.querySelector(".masthead");
const indexButton = byId("show-index");
const detailsButton = byId("show-details");
const closeButton = byId("close-sidebar");
const debugButton = byId("show-debug");
const debugPanel = byId("map-debug");
const debugForm = byId("debug-controls");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const dynamicsInputs = debugForm.querySelectorAll("input[type=range]");

const nodeButton = id => nodeLayer.querySelector('[data-id="' + CSS.escape(id) + '"]');
const drawerOpen = () => sidebar.classList.contains("open");

let marks = readStorage(chapterKey);
let oldMarks = readStorage(legacyKey);
let model = createLearningModel(marks, oldMarks);
const expanded = new Set();
let selected = null;
let drawerOpener = null;

const graph = createMap({
  viewport,
  canvas: byId("edges"),
  riverCanvas: byId("river"),
  world: byId("world"),
  nodes: nodeLayer,
  activate: activateNode,
});

/* ------------------------------------------------------------------ 小工具 */

function readStorage(key) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) ?? "{}");
    return parsed && typeof parsed === "object" ? { ...parsed } : {};
  } catch {
    return {};
  }
}

function make(tag, text, className) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function announce(text) {
  if (mapStatus.textContent !== text) mapStatus.textContent = text;
}

function saveState(key, records) {
  try {
    localStorage.setItem(key, JSON.stringify(records));
    sideFooter.textContent = "已保存在当前浏览器。";
  } catch {
    sideFooter.textContent = "浏览器保存失败，刷新后改动可能丢失。";
  }
}

const graphView = () => ({ selected, mastery: model.state });

function transport(opts = {}) {
  const layout = layoutMap(model.roots, model.children, expanded, model.color);
  const visible = new Set(layout.nodes.map(node => node.id));
  graph.setGraph(layout, model.visibleLinks(visible), graphView(), opts);
}

function syncSelection() {
  graph.setSelected(selected);
}

function activateNode(id) {
  if (model.children(id).length) toggleBranch(id);
  else openNode(id);
}

function toggleBranch(id) {
  const item = model.nodes.get(id);
  const wasOpen = expanded.has(id);
  if (wasOpen) expanded.delete(id);
  else expanded.add(id);
  selected = id;
  transport();
  if (!wasOpen) graph.frameCourse(id);
  announce((wasOpen ? "已收起 " : "已展开 ") + item.title);
  renderSidebar();
}

function openNode(id, options = {}) {
  if (!model.active.has(id)) return;
  const item = model.nodes.get(id);
  const toOpen = model.ancestors(id).filter(parent => !expanded.has(parent.id));
  if (options.expand && model.children(id).length && !expanded.has(id)) toOpen.push(item);
  for (const parent of toOpen) expanded.add(parent.id);
  selected = id;
  if (toOpen.length) transport();
  else syncSelection();
  if (expanded.has(id)) graph.frameCourse(id);
  else graph.reveal(id);
  renderSidebar();

  if (options.dismiss && compact.matches) {
    closeDrawer({ restore: false });
    focusWithRetry(nodeButton(id));
  } else if (!options.expand && item.kind !== "course" && compact.matches && !drawerOpen()) {
    openDrawer(nodeButton(id));
    focusSideStartSoon();
  }
  announce("已打开 " + item.title);
}

function locateInGraph(id) {
  if (compact.matches) closeDrawer({ restore: false });
  if (expanded.has(id)) graph.frameCourse(id);
  else graph.reveal(id);
  if (compact.matches) focusWithRetry(nodeButton(id));
  announce("已在图中定位 " + model.nodes.get(id).title);
}

/* ------------------------------------------------------------------ 侧栏骨架 */

function crumbs(items) {
  const nav = make("nav", "", "side-crumbs");
  nav.setAttribute("aria-label", "位置");
  items.forEach((item, position) => {
    if (position) {
      const separator = make("span", "/");
      separator.setAttribute("aria-hidden", "true");
      nav.append(separator);
    }
    if (item.onClick) {
      const button = make("button", item.label, "crumb");
      button.type = "button";
      button.addEventListener("click", item.onClick);
      nav.append(button);
    } else {
      const current = make("span", item.label, "crumb");
      current.setAttribute("aria-current", "page");
      nav.append(current);
    }
  });
  sideContent.append(nav);
}

function heading(title, eyebrow) {
  if (eyebrow) sideContent.append(make("p", eyebrow, "eyebrow"));
  const element = make("h2", title);
  element.id = "side-title";
  element.tabIndex = -1;
  sideContent.append(element);
}

function actions(entries) {
  const bar = make("div", "", "side-actions");
  for (const entry of entries) {
    const button = make("button", entry.label, "action-button");
    button.type = "button";
    button.addEventListener("click", entry.onClick);
    bar.append(button);
  }
  sideContent.append(bar);
}

function buildList(entries) {
  const list = make("ul", "", "side-list");
  for (const entry of entries) {
    const row = make("li");
    const button = make("button", "", "side-link");
    button.type = "button";
    if (entry.status) button.dataset.progress = entry.status;
    if (entry.color) {
      const dot = make("span", "", entry.isCourse ? "index-dot" : "item-dot");
      dot.setAttribute("aria-hidden", "true");
      dot.style.setProperty("--node-color", entry.color);
      button.append(dot);
    }
    button.append(make("span", entry.label, "item-label"));
    if (entry.count) button.append(make("span", entry.count, "item-count"));
    if (entry.state) button.append(make("span", entry.state, "item-state"));
    button.addEventListener("click", entry.onClick);
    row.append(button);
    list.append(row);
  }
  return list;
}

function section(title, entries) {
  if (!entries.length) return;
  sideContent.append(make("h3", title), buildList(entries));
}

// 详情视图有 h2#side-title；索引视图没有，退到第一项。
function sideFocusTarget() {
  return byId("side-title")
    ?? sideContent.querySelector(".side-link")
    ?? sideContent.querySelector(".crumb")
    ?? sideContent.querySelector("button");
}

function focusSideStart() {
  focusWithRetry(sideFocusTarget());
}

// 面板刚切 inert 或刚从 visibility:hidden 过渡出来时，当帧 focus 会被浏览器忽略，重试几帧。
function focusWithRetry(target, tries = 3) {
  if (!target || !target.isConnected) return;
  target.focus({ preventScroll: true });
  if (document.activeElement === target || tries <= 0) return;
  requestAnimationFrame(() => focusWithRetry(target, tries - 1));
}

// 抽屉从 visibility:hidden 过渡到可见有 170ms，过早聚焦会被丢弃；按帧重试直到成功或超时。
function focusSideStartSoon() {
  const started = performance.now();
  const tick = () => {
    if (!drawerOpen()) return;
    const target = sideFocusTarget();
    if (target) {
      target.focus({ preventScroll: true });
      if (sidebar.contains(document.activeElement)) return;
    }
    if (performance.now() - started > 400) return;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(() => requestAnimationFrame(tick));
}

function listEntry(item, options = {}) {
  const state = model.state(item.id);
  const count = model.children(item.id).length;
  const label = options.withCourse ? item.title + " · " + model.owner(item.id).title : item.title;
  return {
    label,
    color: model.color(item.id),
    isCourse: item.kind === "course",
    count: count ? count + (item.kind === "course" ? " 章" : " 项") : "",
    state: statusLabels[state],
    status: state,
    onClick: () => openNode(item.id, options),
  };
}

function renderIndexView() {
  section("可学下一步", model.suggested.map(node => listEntry(node, { withCourse: true })));
  tiers.forEach((title, tier) => {
    const group = model.roots.filter(course => course.tier === tier);
    if (!group.length) return;
    const block = make("section", "", "index-group");
    block.append(make("h3", title), buildList(group.map(course => listEntry(course, { expand: true, dismiss: true }))));
    sideContent.append(block);
  });

  const reset = make("button", "重置本机标记", "quiet-button");
  reset.type = "button";
  reset.addEventListener("click", resetMastery);
  sideContent.append(reset);
}

function renderDetail(item) {
  const lineage = model.ancestors(item.id).reverse();
  const parent = lineage.at(-1);
  const children = model.children(item.id);
  const type = item.kind === "course" ? "章节" : item.kind === "chapter" ? "知识点" : "子技能";
  crumbs([
    { label: "课程索引", onClick: showIndexView },
    ...lineage.map(ancestor => ({ label: ancestor.title, onClick: () => openNode(ancestor.id) })),
    { label: item.title },
  ]);
  heading(item.title, parent?.title ?? tiers[item.tier]);

  const progress = make("p", statusLabels[model.state(item.id)], "detail-progress");
  progress.dataset.progress = model.state(item.id);
  sideContent.append(progress);
  if (item.summary || item.description) sideContent.append(make("p", item.summary ?? item.description, "side-lead"));
  if (item.question) sideContent.append(make("p", item.question, "side-lead"));
  if (item.source) sideContent.append(make("p", [item.date, item.source].filter(Boolean).join(" · "), "evidence-source"));
  if (item.outline?.length && !children.some(child => child.kind === "chapter")) {
    const outline = make("ul", "", "chapter-outline");
    for (const entry of item.outline) outline.append(make("li", entry));
    sideContent.append(make("h3", "主要内容"), outline);
  }

  const commands = [];
  if (children.length) {
    commands.push({ label: (expanded.has(item.id) ? "收起" : "展开") + type, onClick: () => toggleBranch(item.id) });
  }
  if (parent) commands.push({ label: "返回" + (parent.kind === "course" ? "父课程" : "上一级"), onClick: () => openNode(parent.id) });
  commands.push({ label: "在图中定位", onClick: () => locateInGraph(item.id) });
  actions(commands);

  section(type, children.map(child => listEntry(child, { expand: true })));
  if (item.kind === "topic" || item.kind === "chapter") sideContent.append(masteryControl(item));

  const relationEntries = ids => [...new Set(ids)].map(id => {
    const node = model.nodes.get(id);
    return listEntry(node, { withCourse: model.owner(id).id !== model.owner(item.id).id && node.kind !== "course", dismiss: true });
  });
  const prerequisites = model.links.filter(([, , kind]) => kind === "prerequisite");
  const related = model.links.filter(([a, b, kind]) => kind === "association" && (a === item.id || b === item.id));
  section("知识关联", relationEntries(related.map(([a, b]) => a === item.id ? b : a)));
  section("先修", relationEntries(prerequisites.filter(([, b]) => b === item.id).map(([a]) => a)));
  section("后续", relationEntries(prerequisites.filter(([a]) => a === item.id).map(([, b]) => b)));
}

function masteryControl(item) {
  const fragment = byId("mastery-template").content.cloneNode(true);
  const select = fragment.querySelector("select");
  select.id = "mastery-control";
  select.value = model.statusFor(item.id) === "unknown" ? "unknown" : marks[item.id] ?? "";
  if (!select.value && Object.hasOwn(marks, item.id)) select.value = model.statusFor(item.id) ?? "";
  select.setAttribute("aria-label", "掌握状态：" + item.title);
  select.addEventListener("change", () => {
    if (select.value) marks[item.id] = select.value;
    else delete marks[item.id];
    const value = select.value;
    const scroll = sideContent.scrollTop;
    model = createLearningModel(marks, oldMarks);
    if (!model.active.has(selected)) selected = model.ancestors(item.id).find(node => model.active.has(node.id))?.id ?? null;
    transport();
    renderSidebar(true);
    sideContent.scrollTop = scroll;
    focusWithRetry(byId("mastery-control") ?? sideFocusTarget());
    saveState(chapterKey, marks);
    announce(value ? "已标为" + statusLabels[value] : "已恢复示例状态");
  });
  return fragment;
}

function renderSidebar(retainFocus = false) {
  const previous = document.activeElement;
  const hadFocusInside = sideContent.contains(previous);
  const item = model.nodes.get(selected);
  detailsButton.hidden = !item;
  sideContent.replaceChildren();
  sideLabel.textContent = item ? { course: "课程详情", chapter: "章节详情", topic: "技能详情" }[item.kind] : "课程索引";
  sidebar.setAttribute("aria-labelledby", item ? "side-title" : "side-header-label");
  sideFooter.textContent = storageNote;

  if (item) renderDetail(item);
  else renderIndexView();

  sideContent.scrollTop = 0;
  if (retainFocus) return;
  if (drawerOpen()) focusSideStartSoon();
  else if (hadFocusInside) focusWithRetry(sideFocusTarget());
}

function showIndexView() {
  selected = null;
  renderSidebar();
  syncSelection();
  if (compact.matches) {
    openDrawer(indexButton);
    focusSideStartSoon();
  } else {
    sideFocusTarget()?.focus({ preventScroll: true });
  }
}

function resetMastery() {
  if (!confirm("清除当前浏览器的手动标记，恢复示例状态？")) return;
  marks = {};
  oldMarks = {};
  let message = "已恢复示例状态。";
  try {
    localStorage.removeItem(chapterKey);
    localStorage.removeItem(legacyKey);
  } catch {
    message = "浏览器保存失败，刷新后旧标记可能仍在。";
  }
  model = createLearningModel(marks, oldMarks);
  selected = null;
  transport();
  renderSidebar();
  sideFooter.textContent = message;
}

/* ------------------------------------------------------------------ 窄屏抽屉 */

function openDrawer(opener) {
  if (!compact.matches || drawerOpen()) return;
  setDebugOpen(false);
  drawerOpener = opener && opener !== document.body ? opener : null;
  sidebar.classList.add("open");
  sidebar.setAttribute("role", "dialog");
  sidebar.setAttribute("aria-modal", "true");
  backdrop.hidden = false;
  mapPanel.inert = true;
  masthead.inert = true;
  indexButton.setAttribute("aria-expanded", String(opener === indexButton));
  detailsButton.setAttribute("aria-expanded", String(opener !== indexButton));
}

function closeDrawer(options = {}) {
  if (!drawerOpen()) return;
  const restore = options.restore !== false;
  sidebar.classList.remove("open");
  sidebar.removeAttribute("role");
  sidebar.removeAttribute("aria-modal");
  backdrop.hidden = true;
  mapPanel.inert = false;
  masthead.inert = false;
  indexButton.setAttribute("aria-expanded", "false");
  detailsButton.setAttribute("aria-expanded", "false");
  const opener = drawerOpener;
  drawerOpener = null;
  if (!restore) return;
  // 发起节点可能已被 renderSidebar / 重排重建，按 id 重新查一次再聚焦。
  const id = opener?.dataset?.id;
  const target = (id ? nodeButton(id) : null) ?? (opener?.isConnected ? opener : null);
  if (target) {
    if (id) revealIfNeeded(target, id);
    focusWithRetry(target);
    return;
  }
  // 发起节点确实不在了（比如课程被收起），退回索引入口，焦点不悬空。
  focusWithRetry(indexButton);
}

// 只在节点真的跑出视口时才动相机，避免关抽屉时无谓地改变取景。
function revealIfNeeded(element, id) {
  const box = viewport.getBoundingClientRect();
  const rect = element.getBoundingClientRect();
  if (rect.top >= box.top && rect.left >= box.left && rect.bottom <= box.bottom && rect.right <= box.right) return;
  graph.reveal?.(id, { branch: expanded.has(id) });
}

function tabbables() {
  return Array.from(sidebar.querySelectorAll("button, select, summary, a[href], [tabindex]:not([tabindex='-1'])"))
    .filter(element => !element.disabled && element.getClientRects().length > 0);
}

document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    if (drawerOpen()) {
      event.preventDefault();
      closeDrawer();
    } else if (!debugPanel.hidden) {
      event.preventDefault();
      setDebugOpen(false);
      debugButton.focus();
    }
    return;
  }
  if (event.key !== "Tab" || !drawerOpen()) return;
  const items = tabbables();
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (!sidebar.contains(active) || active === first)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (!sidebar.contains(active) || active === last)) {
    event.preventDefault();
    first.focus();
  }
});

/* ------------------------------------------------------------------ 图谱调试 */

function setDebugOpen(open) {
  debugPanel.hidden = !open;
  debugButton.setAttribute("aria-expanded", String(open));
}

function updateDebugControls() {
  const settings = {};
  for (const input of dynamicsInputs) {
    const value = input.valueAsNumber;
    settings[input.name] = value;
    input.previousElementSibling.value = value.toFixed(2) + "×";
  }
  graph.setDynamics(settings);
}

function updateDebugMotionPreference() {
  for (const group of debugForm.querySelectorAll("[data-dynamics]")) group.disabled = reducedMotion.matches;
  byId("debug-motion-note").hidden = !reducedMotion.matches;
}

debugButton.addEventListener("click", () => setDebugOpen(debugPanel.hidden));
document.addEventListener("pointerdown", event => {
  if (!debugPanel.hidden && !debugPanel.contains(event.target) && !debugButton.contains(event.target)) {
    setDebugOpen(false);
  }
});
debugForm.addEventListener("input", updateDebugControls);
byId("scatter-nodes").addEventListener("click", () => {
  graph.scatter();
  announce("已打散全部节点");
});
byId("reset-debug").addEventListener("click", () => {
  debugForm.reset();
  updateDebugControls();
});
reducedMotion.addEventListener("change", updateDebugMotionPreference);
updateDebugControls();
updateDebugMotionPreference();

/* ------------------------------------------------------------------ 按钮绑定 */

indexButton.addEventListener("click", showIndexView);
detailsButton.addEventListener("click", () => {
  openDrawer(detailsButton);
  focusSideStartSoon();
});
closeButton.addEventListener("click", () => closeDrawer());
backdrop.addEventListener("click", () => closeDrawer());

byId("overview").addEventListener("click", () => {
  const changed = expanded.size > 0;
  expanded.clear();
  selected = null;
  if (changed) transport({ camera: "keep" });
  else syncSelection();
  graph.fit({ scope: "courses", animate: false });
  renderSidebar();
  announce("已回到课程总览");
});

byId("fit").addEventListener("click", () => {
  graph.fit({ scope: "all", animate: false });
  announce("已适配整张图谱");
});

byId("zoom-in").addEventListener("click", () => graph.zoom(1.22));
byId("zoom-out").addEventListener("click", () => graph.zoom(1 / 1.22));

compact.addEventListener("change", () => {
  closeDrawer({ restore: false });
  graph.resize();
  if (expanded.has(selected)) graph.frameCourse(selected);
  else if (selected) graph.reveal(selected);
  else graph.fit({ scope: "courses", animate: false });
});

new ResizeObserver(() => graph.resize()).observe(viewport);

/* ------------------------------------------------------------------ 首屏 */

graph.resize();
transport({ instant: true, camera: "fit-courses" });
renderSidebar();
