import { createRiver } from "./river.js";
import { clamp, stepLayout } from "./forces.js";
import { branchColumns, branchRoom, branchScope } from "./branch-space.js";
import { seedBranchPositions, seedCoursePositions } from "./graph-layout.js";
import { statusLabels } from "./learning-model.js";

const MIN_SCALE = 0.08;
const MAX_SCALE = 2.4;
const DRAG_THRESHOLD = 5;
const MAX_DPR = 2;
const FIXED_STEP = 1 / 120;

function variation(id, salt) {
  let hash = salt;
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return (hash >>> 0) / 4294967296;
}

export function layoutMap(courses, children, expanded, colorOf) {
  const nodes = [];
  let height = 1140;

  function visit(item, depth, level) {
    const branches = children(item.id);
    const open = branches.length > 0 && expanded.has(item.id);
    nodes.push({ ...item, color: colorOf(item.id), depth, level, open, canExpand: branches.length > 0 });
    const extraRows = open ? Math.ceil(branches.length / branchColumns(branches.length)) - 1 : 0;
    height = Math.max(height, depth + level * 172 + extraRows * 81 + 260);
    if (open) for (const child of branches) visit(child, depth, level + 1);
  }

  for (const course of courses) {
    const depth = 135 + course.tier * 255 + (variation(course.id, 93) - 0.5) * 64;
    visit(course, depth, 0);
  }
  return { width: 1470, height, nodes };
}

export function createMap({ viewport, canvas, riverCanvas, world, nodes: layer, activate }) {
  const river = createRiver(riverCanvas);
  const context = canvas ? canvas.getContext("2d") : null;
  const motion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
  const mounted = new Map();
  const pointers = new Map();
  let layout = null;
  let bodies = [];
  let edges = [];
  let rawLinks = [];
  let selected = null;
  let scope = null;
  let masteryOf = () => "unknown";
  let pointed = null;
  let focused = null;
  let camera = { x: 0, y: 0, scale: 1 };
  let width = 0;
  let height = 0;
  let dpr = 1;
  let lastFrame = 0;
  let time = 0;
  let accumulator = 0;
  let panVelocity = null;
  let gestureRect = null;
  let frame = 0;
  let tween = null;
  let drag = null;
  let pinch = null;
  let destroyed = false;
  const dynamics = { flowSpeed: 1, drift: 1 };

  const reduced = () => Boolean(motion && motion.matches);
  const now = () => (typeof performance === "undefined" ? Date.now() : performance.now());

  /* ----- 相机 ----- */

  function clampCamera() {
    camera.scale = clamp(camera.scale, MIN_SCALE, MAX_SCALE);
    if (!layout || !width || !height) return;
    // 边界宽松但可回：允许适度越界，至少留一角图在图内
    const keepX = Math.min(190, width * 0.45);
    const keepY = Math.min(150, height * 0.42);
    camera.x = clamp(camera.x, keepX - layout.width * camera.scale, width - keepX);
    camera.y = clamp(camera.y, keepY - layout.height * camera.scale, height - keepY);
  }

  function applyCamera() {
    if (world) {
      world.style.transform =
        "translate3d(" + camera.x + "px," + camera.y + "px,0) scale(" + camera.scale + ")";
    }
  }

  /* ----- 绘制 ----- */

  function draw(forceRiver = true) {
    applyCamera();
    river.draw(time, camera, bodies, layout, forceRiver, dynamics);
    for (const node of bodies) {
      if (node.drawnX === node.px && node.drawnY === node.py) continue;
      const half = node.radius;
      node.element.style.transform =
        "translate3d(" + node.px + "px," + (node.py - half) + "px,0) translateX(-50%)";
      node.drawnX = node.px;
      node.drawnY = node.py;
    }
    drawEdges();
  }

  function drawRelation({ a, b, kind }, scale, emphasized) {
    const dx = b.px - a.px;
    const dy = b.py - a.py;
    const distance = Math.hypot(dx, dy);
    const gap = distance - a.radius - b.radius;
    if (gap <= 2 / scale) return;
    const ux = dx / distance;
    const uy = dy / distance;
    const startX = a.px + ux * a.radius;
    const startY = a.py + uy * a.radius;
    const endX = b.px - ux * (b.radius + 2 / scale);
    const endY = b.py - uy * (b.radius + 2 / scale);
    const gradient = context.createLinearGradient(startX, startY, endX, endY);
    gradient.addColorStop(0, a.color);
    gradient.addColorStop(1, b.color);
    context.strokeStyle = gradient;
    context.lineWidth = (emphasized ? 2 : 1.25) / scale;
    context.beginPath();
    context.moveTo(startX, startY);
    context.lineTo(endX, endY);
    if (kind === "association") {
      context.setLineDash([4 / scale, 3 / scale]);
      context.stroke();
      context.setLineDash([]);
      return;
    }
    const head = Math.min(7 / scale, gap * 0.22);
    const wing = head * 0.46;
    context.moveTo(endX - ux * head - uy * wing, endY - uy * head + ux * wing);
    context.lineTo(endX, endY);
    context.lineTo(endX - ux * head + uy * wing, endY - uy * head - ux * wing);
    context.stroke();
  }

  function drawEdges() {
    if (!context || !width || !height) return;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    if (!edges.length) return;

    const { x, y, scale } = camera;
    const left = (-x - 36) / scale;
    const right = (width - x + 36) / scale;
    const top = (-y - 36) / scale;
    const bottom = (height - y + 36) / scale;
    const highlight = pointed ?? focused ?? selected;
    const front = [];
    context.save();
    context.translate(x, y);
    context.scale(scale, scale);
    context.lineCap = "round";
    const inFocus = node => {
      for (let current = node; current; current = current.parentRef) {
        if (current.id === highlight) return true;
      }
      return false;
    };

    for (const edge of edges) {
      const { a, b, kind } = edge;
      if ((a.px < left && b.px < left) || (a.px > right && b.px > right) ||
          (a.py < top && b.py < top) || (a.py > bottom && b.py > bottom)) continue;
      const emphasized = scope
        ? scope.branch.has(a) || scope.branch.has(b)
        : highlight && (inFocus(a) || inFocus(b));
      if (kind !== "branch") {
        if (emphasized) front.push(edge);
        else {
          context.globalAlpha = scope ? 0.085 : highlight ? 0.19 : 0.49;
          drawRelation(edge, scale, false);
        }
        continue;
      }
      context.globalAlpha = emphasized ? 0.82 : scope ? 0.18 : 0.52;
      const gradient = context.createLinearGradient(a.px, a.py, b.px, b.py);
      gradient.addColorStop(0, a.color);
      gradient.addColorStop(1, b.color);
      context.strokeStyle = gradient;
      context.lineWidth = 1 / scale;
      context.beginPath();
      context.moveTo(a.px, a.py);
      const bend = (b.py - a.py) * 0.48;
      context.bezierCurveTo(a.px, a.py + bend, b.px, b.py - bend, b.px, b.py);
      context.stroke();
    }
    context.globalAlpha = 0.95;
    for (const edge of front) drawRelation(edge, scale, true);
    context.restore();
  }

  /* ----- 固定步长模拟与画面刷新 ----- */

  function stopFrames() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    lastFrame = 0;
    accumulator = 0;
  }

  function stepTween() {
    if (!tween) return false;
    const t = clamp((now() - tween.start) / tween.duration, 0, 1);
    const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    camera.x = tween.from.x + (tween.to.x - tween.from.x) * eased;
    camera.y = tween.from.y + (tween.to.y - tween.from.y) * eased;
    camera.scale = tween.from.scale + (tween.to.scale - tween.from.scale) * eased;
    if (t >= 1) {
      camera = { x: tween.to.x, y: tween.to.y, scale: tween.to.scale };
      tween = null;
      return false;
    }
    return true;
  }

  function tick(stamp) {
    frame = 0;
    if (destroyed || document.hidden) return;
    const dt = lastFrame ? clamp((stamp - lastFrame) / 1000, 0, 0.05) : 1 / 60;
    lastFrame = stamp;
    if (tween) stepTween();
    if (!reduced() && layout) {
      time += dt;
      accumulator += dt;
      const grip = drag?.moved && drag.node ? drag : null;
      while (accumulator >= FIXED_STEP) {
        stepLayout(bodies, edges, layout, FIXED_STEP, grip, branchRoom(scope, time, false), dynamics, river.velocityAt);
        accumulator -= FIXED_STEP;
      }
      if (panVelocity) {
        camera.x += panVelocity.x * dt;
        camera.y += panVelocity.y * dt;
        clampCamera();
        const damping = Math.exp(-6.6 * dt);
        panVelocity.x *= damping;
        panVelocity.y *= damping;
        if (Math.hypot(panVelocity.x, panVelocity.y) < 7) panVelocity = null;
      }
    }
    draw(reduced());
    if (!reduced() || tween) wake();
  }

  function relax(limit) {
    const settings = { ...dynamics, drift: 0 };
    for (let index = 0; index < limit; index++) {
      stepLayout(bodies, edges, layout, 1 / 60, null, branchRoom(scope, time, true), settings);
    }
  }

  function wake() {
    if (!frame && !document.hidden && !destroyed) frame = requestAnimationFrame(tick);
  }

  function tweenTo(target, duration = 260) {
    panVelocity = null;
    if (reduced() || !(width && height) || duration <= 0) {
      camera = { x: target.x, y: target.y, scale: target.scale };
      clampCamera();
      tween = null;
      draw();
      return;
    }
    tween = {
      from: { x: camera.x, y: camera.y, scale: camera.scale },
      to: { x: target.x, y: target.y, scale: target.scale },
      start: now(),
      duration,
    };
    if (!frame && !document.hidden) frame = requestAnimationFrame(tick);
    else draw();
  }

  /* ----- 节点挂载 ----- */

  function measure(node) {
    const box = node.element;
    node.halfWidth = Math.max(node.radius, box.offsetWidth / 2) + 4;
    node.below = Math.max(node.radius, box.offsetHeight - node.radius);
  }

  function createNode(item) {
    const element = document.createElement("button");
    element.type = "button";
    element.className = "graph-node " + item.kind;
    const dot = document.createElement("span");
    dot.className = "node-dot";
    dot.setAttribute("aria-hidden", "true");
    const progress = document.createElement("span");
    progress.className = "node-progress";
    dot.append(progress);
    const label = document.createElement("span");
    label.className = "node-text";
    label.textContent = item.title;
    element.append(dot, label);
    element.style.setProperty("--node-color", item.color);
    element.dataset.id = item.id;
    element.addEventListener("click", event => {
      // Pointer clicks resolve against the node captured at pointerdown.
      if (event.detail === 0) activate?.(item.id);
    });
    function highlight() {
      paint();
      drawEdges();
    }
    element.addEventListener("pointerenter", event => {
      if (event.pointerType !== "mouse") return;
      pointed = item.id;
      highlight();
    });
    element.addEventListener("pointerleave", () => {
      if (pointed !== item.id) return;
      pointed = null;
      highlight();
    });
    element.addEventListener("focus", () => {
      if (!element.matches(":focus-visible")) return;
      focused = item.id;
      reveal(item.id);
      highlight();
    });
    element.addEventListener("blur", () => {
      if (focused !== item.id) return;
      focused = null;
      highlight();
    });
    layer.append(element);
    return { ...item, element, vx: 0, vy: 0, px: 0, py: 0 };
  }

  /* ----- 图同步：已存在节点坐标必须保留 ----- */

  function setGraph(nextLayout, links, view = {}, opts = {}) {
    if (!nextLayout || destroyed) return;
    const first = layout === null;
    const changed = layout !== nextLayout || rawLinks !== links;
    layout = nextLayout;
    selected = view.selected ?? null;
    if (typeof view.mastery === "function") masteryOf = view.mastery;
    if (changed) {
      rawLinks = links;
      const births = [];
      const visible = new Set(layout.nodes.map(item => item.id));
      for (const [id, node] of mounted) {
        if (visible.has(id)) continue;
        node.element.remove();
        mounted.delete(id);
        if (pointed === id) pointed = null;
        if (focused === id) focused = null;
      }
      for (const item of layout.nodes) {
        const existing = mounted.get(item.id);
        if (existing) {
          if (existing.color !== item.color) existing.element.style.setProperty("--node-color", item.color);
          Object.assign(existing, item);
          continue;
        }

        const node = createNode(item);
        const parent = mounted.get(item.parent);
        node.parentRef = parent;
        const angle = Math.PI * variation(item.id, 17);
        const spread = item.level > 1 ? 85 : 125;
        node.px = parent ? parent.px + Math.cos(angle) * spread : 120 + variation(item.id, 42) * (layout.width - 240);
        node.py = parent ? parent.py + 90 + Math.sin(angle) * 46 : item.depth + (variation(item.id, 7) - 0.5) * 108;
        mounted.set(item.id, node);
        births.push(node);
      }
      bodies = layout.nodes.map(item => mounted.get(item.id));
      orderElements(layout);
      rebuildEdges();
      sizeNodes();
      if (first) seedCoursePositions(bodies, edges, layout.width);
      else if (births.length) seedBranchPositions(births, edges, layout.width);
      syncBranch();
      if (!first && !reduced()) animateArrival(births);
      if (first) relax(1650);
      else if (opts.instant || reduced()) relax(bodies.length > 140 ? 160 : 390);
      if (!reduced()) wake();
    }
    paint();
    if (!width || !height) resize();
    if (first || opts.camera === "fit-courses") fit({ scope: "courses" });
    else if (opts.camera === "fit-all") fit({ scope: "all" });
    else draw();
  }

  function orderElements(nextLayout) {
    if (!layer) return;
    let previous = null;
    for (const item of nextLayout.nodes) {
      const node = mounted.get(item.id);
      if (!node) continue;
      const element = node.element;
      if (element.previousElementSibling !== previous || element.parentElement !== layer) {
        layer.insertBefore(element, previous ? previous.nextElementSibling : layer.firstChild);
      }
      previous = element;
    }
  }

  function rebuildEdges() {
    edges = [];
    for (const node of bodies) {
      node.degree = 0;
      node.neighbors = new Set();
    }
    for (const [from, to, kind] of rawLinks) {
      const a = mounted.get(from);
      const b = mounted.get(to);
      if (!a || !b || a === b) continue;
      a.neighbors.add(b.id);
      b.neighbors.add(a.id);
      a.degree++;
      b.degree++;
      edges.push({ a, b, kind });
    }
  }

  function sizeNodes() {
    const counts = bodies.map(node => node.degree).sort((a, b) => a - b);
    const reference = clamp(counts[Math.floor(counts.length * 0.95)] ?? 0, 6, 24);
    for (const node of bodies) {
      const ratio = node.degree / reference;
      // 在高连接区减慢增长，让节点仍可区分，同时防止遮住邻居。
      const weight = ratio <= 1 ? 0.85 * Math.sqrt(ratio) : 1 - 0.15 / ratio;
      node.radius = node.parent ? 7 + 8 * weight : 12 + 17 * weight;
      node.mass = 0.75 + (node.radius / 21) ** 3;
      node.element.style.setProperty("--dot", (node.radius * 2) + "px");
      node.drawnX = undefined;
    }
    for (const node of bodies) measure(node);
  }

  function paint() {
    const choice = mounted.get(selected);
    const focus = mounted.get(pointed ?? focused ?? selected);
    for (const node of bodies) {
      const { element, id, parent, open, canExpand } = node;
      const progress = masteryOf(id);
      element.dataset.progress = progress;
      element.setAttribute("aria-description", statusLabels[progress]);
      if (canExpand) element.setAttribute("aria-expanded", String(open));
      else element.removeAttribute("aria-expanded");
      if (id === selected) element.setAttribute("aria-current", "true");
      else element.removeAttribute("aria-current");
      element.classList.toggle("is-open", open);
      element.classList.toggle("is-selected", id === selected);
      element.classList.toggle("is-related", scope ? scope.linked.has(node) : Boolean(focus?.neighbors.has(id)));
      element.classList.toggle("is-branch-focus", Boolean(scope?.branch.has(node)));
      element.classList.toggle("is-muted", Boolean(scope && !scope.primary.has(node)));
      element.classList.toggle("in-branch", Boolean(node.parentRef?.open || (parent && parent === choice?.parent)));
      element.classList.toggle("is-mastered", progress === "independent");
    }
  }

  function syncBranch() {
    scope = branchScope(mounted.get(selected), bodies, edges, time, scope);
  }

  function animateArrival(nodes) {
    for (const [index, node] of nodes.entries()) {
      node.element.style.setProperty("--arrival-delay", Math.min(index, 5) * 22 + "ms");
      node.element.classList.add("is-arriving");
      node.element.querySelector(".node-dot").addEventListener("animationend", () => {
        node.element.classList.remove("is-arriving");
        node.element.style.removeProperty("--arrival-delay");
      }, { once: true });
    }
  }

  /* ----- 适配与取景 ----- */

  function bounds(list) {
    if (!list.length) return null;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const node of list) {
      const halfX = node.halfWidth || 40;
      const radius = node.radius;
      if (node.px - halfX < minX) minX = node.px - halfX;
      if (node.px + halfX > maxX) maxX = node.px + halfX;
      if (node.py - radius < minY) minY = node.py - radius;
      if (node.py + node.below > maxY) maxY = node.py + node.below;
    }
    return { minX, maxX, minY, maxY };
  }

  const READABLE_FLOOR = 0.68;

  function fit(opts = {}) {
    if (!layout || !width || !height) return;
    const scope = opts.scope === "all" ? "all" : "courses";
    const box = bounds(scope === "all" ? bodies : bodies.filter(node => !node.parent));
    if (!box) return;
    panVelocity = null;
    const padX = Math.min(48, width * 0.06);
    const padY = Math.min(44, height * 0.07);
    const boxWidth = Math.max(90, box.maxX - box.minX);
    const boxHeight = Math.max(90, box.maxY - box.minY);
    const scale = clamp(Math.min((width - padX * 2) / boxWidth, (height - padY * 2) / boxHeight), MIN_SCALE, 1.15);
    const centerX = (box.minX + box.maxX) / 2;
    const centerY = (box.minY + box.maxY) / 2;

    const target = {
      scale,
      x: width / 2 - centerX * scale,
      y: height / 2 - centerY * scale,
    };
    if (opts.animate === true) tweenTo(target, 240);
    else {
      camera = { x: target.x, y: target.y, scale: target.scale };
      clampCamera();
      tween = null;
      draw();
    }
  }

  function zoom(factor, anchor) {
    if (!layout) return;
    const ax = anchor && Number.isFinite(anchor.x) ? anchor.x : width / 2;
    const ay = anchor && Number.isFinite(anchor.y) ? anchor.y : height / 2;
    const next = clamp(camera.scale * factor, MIN_SCALE, MAX_SCALE);
    if (Math.abs(next - camera.scale) < 1e-6) return;
    tween = null;
    // 指针下的世界点缩放前后必须不动
    const worldX = (ax - camera.x) / camera.scale;
    const worldY = (ay - camera.y) / camera.scale;
    panVelocity = null;
    camera.scale = next;
    camera.x = ax - worldX * next;
    camera.y = ay - worldY * next;
    clampCamera();
    if (!frame) draw();
  }

  function reveal(id, opts = {}) {
    const node = mounted.get(id);
    if (!node || !width || !height) return;
    tween = null;
    const marginX = Math.min(104, width * 0.15);
    const top = Math.min(72, height * 0.12);
    const bottom = opts.branch ? Math.min(height * 0.4, 230) : Math.min(92, height * 0.15);
    const screenX = node.px * camera.scale + camera.x;
    const screenY = node.py * camera.scale + camera.y;
    const half = (node.halfWidth || 60) * camera.scale;
    let dx = 0;
    let dy = 0;
    if (screenX - half < marginX) dx = marginX - (screenX - half);
    else if (screenX + half > width - marginX) dx = width - marginX - (screenX + half);
    if (screenY < top) dy = top - screenY;
    else if (screenY > height - bottom) dy = height - bottom - screenY;
    if (!dx && !dy) return;
    camera.x += dx;
    camera.y += dy;
    clampCamera();
    if (!frame) draw();
  }

  // 优先容纳当前分支，空间足够时也取景到它的先修与后续。
  function frameCourse(id) {
    const node = mounted.get(id);
    if (!node || !width || !height) return;
    const branch = new Set(bodies.filter(item => item.id === id || item.parent === id));
    const neighbors = new Set();
    for (const { a, b, kind } of edges) {
      if (kind === "branch" || branch.has(a) === branch.has(b)) continue;
      neighbors.add(branch.has(a) ? b : a);
    }
    const padX = 20;
    const padY = Math.min(60, height * 0.12);
    const branchFloor = Math.min(READABLE_FLOOR, width / 620);
    let box = bounds([...branch]);
    const distance = item => Math.hypot(item.px - node.px, item.py - node.py);
    for (const neighbor of [...neighbors].sort((a, b) => distance(a) - distance(b))) {
      const candidate = bounds([...branch, neighbor]);
      if ((candidate.maxX - candidate.minX) * branchFloor > width - padX * 2 ||
          (candidate.maxY - candidate.minY) * branchFloor > height - padY * 2) continue;
      branch.add(neighbor);
      box = candidate;
    }
    const fitScale = Math.min(
      (width - padX * 2) / (box.maxX - box.minX),
      (height - padY * 2) / (box.maxY - box.minY),
    );
    const scale = clamp(Math.min(Math.max(camera.scale, READABLE_FLOOR), fitScale), branchFloor, 1.2);
    const minX = padX - box.minX * scale;
    const maxX = width - padX - box.maxX * scale;
    const minY = padY - box.minY * scale;
    const maxY = height - padY - box.maxY * scale;
    const currentX = node.px * (camera.scale - scale) + camera.x;
    const currentY = node.py * (camera.scale - scale) + camera.y;
    const x = minX <= maxX ? clamp(currentX, minX, maxX) : width / 2 - node.px * scale;
    const y = minY <= maxY ? clamp(currentY, minY, maxY) : minY;
    tweenTo({ x, y, scale }, 260);
  }

  /* ----- 手势 ----- */

  function localPoint(event, rect = gestureRect ?? viewport.getBoundingClientRect()) {
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function grabPointer(pointerId) {
    if (viewport.hasPointerCapture(pointerId)) return;
    try { viewport.setPointerCapture(pointerId); }
    catch { /* The pointer may already have ended. */ }
  }

  function pinchState() {
    const [a, b] = pointers.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, span: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  }

  function singleGesture(pointerId, point, stamp, resumed = false) {
    return { pointerId, start: point, last: point, lastMoveAt: stamp, moved: resumed, vx: 0, vy: 0 };
  }

  function onPointerDown(event) {
    if (destroyed || pointers.size >= 2 || (event.pointerType === "mouse" && event.button !== 0)) return;
    tween = null;
    panVelocity = null;
    gestureRect = viewport.getBoundingClientRect();
    const point = localPoint(event);
    pointers.set(event.pointerId, point);
    if (pointers.size === 2) {
      drag = null;
      pinch = pinchState();
      for (const id of pointers.keys()) grabPointer(id);
      viewport.classList.add("dragging");
      return;
    }
    drag = singleGesture(event.pointerId, point, event.timeStamp);
    const button = event.target instanceof Element ? event.target.closest(".graph-node") : null;
    let target = button ? mounted.get(button.dataset.id) : null;
    if (!target && event.pointerType !== "mouse") {
      let closest = Infinity;
      for (const node of bodies) {
        const dx = node.px * camera.scale + camera.x - point.x;
        const dy = node.py * camera.scale + camera.y - point.y;
        const distance = Math.hypot(dx, dy);
        if (distance < Math.max(14, node.radius * camera.scale + 5) && distance < closest) {
          closest = distance;
          target = node;
        }
      }
    }
    drag.target = target;
    if (button && target) {
      drag.node = target;
      drag.offsetX = target.px - (point.x - camera.x) / camera.scale;
      drag.offsetY = target.py - (point.y - camera.y) / camera.scale;
    }
  }

  function onPointerMove(event) {
    if (destroyed || !pointers.has(event.pointerId)) return;
    const point = localPoint(event);
    pointers.set(event.pointerId, point);
    if (pinch) {
      const next = pinchState();
      const worldX = (pinch.x - camera.x) / camera.scale;
      const worldY = (pinch.y - camera.y) / camera.scale;
      camera.scale = clamp(camera.scale * next.span / pinch.span, MIN_SCALE, MAX_SCALE);
      camera.x = next.x - worldX * camera.scale;
      camera.y = next.y - worldY * camera.scale;
      clampCamera();
      pinch = next;
      wake();
      return;
    }
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.moved) {
      if (Math.hypot(point.x - drag.start.x, point.y - drag.start.y) < DRAG_THRESHOLD) return;
      drag.moved = true;
      viewport.classList.add("dragging");
      grabPointer(drag.pointerId);
    }
    if (drag.node) {
      drag.x = clamp((point.x - camera.x) / camera.scale + drag.offsetX, 15, layout.width - 15);
      drag.y = clamp((point.y - camera.y) / camera.scale + drag.offsetY, -70, layout.height + 65);
      if (reduced()) {
        drag.node.px = drag.x;
        drag.node.py = drag.y;
        drag.node.vx = drag.node.vy = 0;
      }
    } else {
      const dx = point.x - drag.last.x;
      const dy = point.y - drag.last.y;
      const elapsed = clamp((event.timeStamp - drag.lastMoveAt) / 1000, 0.008, 0.12);
      drag.vx = clamp(drag.vx * 0.48 + dx / elapsed * 0.52, -1450, 1450);
      drag.vy = clamp(drag.vy * 0.48 + dy / elapsed * 0.52, -1450, 1450);
      camera.x += dx;
      camera.y += dy;
      clampCamera();
    }
    drag.last = point;
    drag.lastMoveAt = event.timeStamp;
    wake();
  }

  function onPointerUp(event) {
    if (!pointers.delete(event.pointerId)) return;
    if (pinch && pointers.size === 1) {
      const [[remaining, point]] = pointers;
      drag = singleGesture(remaining, point, event.timeStamp, true);
      pinch = null;
      return;
    }
    const released = drag;
    drag = null;
    pinch = null;
    gestureRect = null;
    viewport.classList.remove("dragging");
    if (event.type !== "pointerup" || !released) return;
    if (!released.moved && released.target) {
      activate?.(released.target.id);
    } else if (released.moved && !released.node && !reduced() && event.timeStamp - released.lastMoveAt < 95) {
      panVelocity = { x: released.vx, y: released.vy };
      wake();
    }
  }

  function onWheel(event) {
    if (destroyed) return;
    event.preventDefault();
    zoom(Math.exp(-event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height : 1) * 0.0016), localPoint(event));
  }

  function onVisibility() {
    if (document.hidden) stopFrames();
    else if (!reduced() || tween) wake();
  }

  function onMotionPreference() {
    if (reduced()) {
      panVelocity = null;
      stopFrames();
      draw();
    } else wake();
  }

  /* ----- 对外接口 ----- */

  function resize() {
    if (!viewport) return;
    width = viewport.clientWidth || width;
    height = viewport.clientHeight || height;
    dpr = Math.min(typeof devicePixelRatio === "number" ? devicePixelRatio : 1, MAX_DPR);
    if (canvas) {
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
    }
    river.resize(width, height, dpr);
    if (layout) clampCamera();
    draw();
  }

  function setSelected(id) {
    const next = id ?? null;
    if (selected === next) return;
    selected = next;
    syncBranch();
    paint();
    draw();
  }

  function setDynamics(settings) {
    Object.assign(dynamics, settings);
  }

  function scatter() {
    if (destroyed || !bodies.length) return;
    const spanX = layout.width - 172;
    const spanY = layout.height - 152;
    const columns = Math.ceil(Math.sqrt(bodies.length * spanX / spanY));
    const rows = Math.ceil(bodies.length / columns);
    const slots = Array.from({ length: columns * rows }, (_, index) => ({
      x: 86 + (index % columns + 0.25 + Math.random() * 0.5) * spanX / columns,
      y: 76 + (Math.floor(index / columns) + 0.25 + Math.random() * 0.5) * spanY / rows,
    }));
    for (let i = slots.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [slots[i], slots[j]] = [slots[j], slots[i]];
    }
    const minimumMove = Math.min(spanX, spanY) * 0.13;
    for (const node of bodies) {
      const away = slots.findIndex(slot => Math.hypot(slot.x - node.px, slot.y - node.py) >= minimumMove);
      const [slot] = slots.splice(away >= 0 ? away : 0, 1);
      node.px = slot.x;
      node.py = slot.y;
      node.vx = node.vy = node.noiseX = node.noiseY = 0;
    }
    // Relocating the obstacles is an external layout edit, not a wall impulse.
    river.resetWallVelocity();
    fit({ scope: "all" });
    if (!reduced()) wake();
  }

  function getLayout() {
    return layout;
  }

  function destroy() {
    destroyed = true;
    stopFrames();
    motion?.removeEventListener("change", onMotionPreference);
    viewport.removeEventListener("pointerdown", onPointerDown);
    document.removeEventListener("pointermove", onPointerMove);
    document.removeEventListener("pointerup", onPointerUp);
    document.removeEventListener("pointercancel", onPointerUp);
    viewport.removeEventListener("lostpointercapture", onPointerUp);
    viewport.removeEventListener("wheel", onWheel);
    document.removeEventListener("visibilitychange", onVisibility);
    pointers.clear();
    mounted.clear();
    bodies = [];
    edges = [];
  }

  viewport.addEventListener("pointerdown", onPointerDown);
  document.addEventListener("pointermove", onPointerMove);
  document.addEventListener("pointerup", onPointerUp);
  document.addEventListener("pointercancel", onPointerUp);
  viewport.addEventListener("lostpointercapture", onPointerUp);
  viewport.addEventListener("wheel", onWheel, { passive: false });
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisibility);
  motion?.addEventListener("change", onMotionPreference);
  resize();

  return { setGraph, setSelected, fit, zoom, reveal, frameCourse, resize, setDynamics, scatter, getLayout, destroy };
}
