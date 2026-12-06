import { clamp } from "./forces.js";
import { branchColumns } from "./branch-space.js";

function turn(a, b, c) {
  return (b.px - a.px) * (c.py - a.py) - (b.py - a.py) * (c.px - a.px);
}

function scoreLayout(edges, width, obstacles) {
  let cost = 0;
  for (let i = 0; i < edges.length; i++) {
    const { a, b } = edges[i];
    cost += Math.abs(a.px - b.px) / width;
    for (const node of obstacles) {
      if (node === a || node === b) continue;
      const half = Math.min(node.halfWidth, 72);
      const top = node.py - node.radius;
      const bottom = node.py + node.below;
      if (Math.min(a.px, b.px) > node.px + half || Math.max(a.px, b.px) < node.px - half ||
          Math.min(a.py, b.py) > bottom || Math.max(a.py, b.py) < top) continue;
      const centerY = (top + bottom) / 2;
      const depth = (bottom - top) / 2;
      const x = (a.px - node.px) / half;
      const y = (a.py - centerY) / depth;
      const dx = (b.px - a.px) / half;
      const dy = (b.py - a.py) / depth;
      const along = clamp(-(x * dx + y * dy) / Math.max(0.01, dx * dx + dy * dy), 0, 1);
      if ((x + dx * along) ** 2 + (y + dy * along) ** 2 < 1) cost += 0.44;
    }
    for (let j = i + 1; j < edges.length; j++) {
      const { a: c, b: d } = edges[j];
      if (a === c || a === d || b === c || b === d) continue;
      if (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0) {
        cost += 2.5;
      }
    }
  }
  return cost;
}

function improveOrder(groups, edges, width, trials) {
  if (!groups.length || !edges.length) return;
  let seed = 37964;
  function roll() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const moving = groups.flat();
  let cost = scoreLayout(edges, width, moving);
  let bestCost = cost;
  let best = moving.map(node => node.px);
  for (let trial = 0; trial < trials; trial++) {
    const group = groups[Math.floor(roll() * groups.length)];
    const a = group[Math.floor(roll() * group.length)];
    const b = group[Math.floor(roll() * group.length)];
    if (a === b) continue;
    const left = a.px;
    const right = b.px;
    a.px = right;
    b.px = left;
    const next = scoreLayout(edges, width, moving);
    const temperature = 1.6 * (1 - trial / trials) ** 2 + 0.025;
    if (next <= cost || roll() < Math.exp((cost - next) / temperature)) {
      cost = next;
      if (cost < bestCost) {
        bestCost = cost;
        best = moving.map(node => node.px);
      }
    } else {
      a.px = left;
      b.px = right;
    }
  }
  moving.forEach((node, index) => { node.px = best[index]; });
}

export function seedCoursePositions(nodes, edges, width) {
  const rows = new Map();
  for (const node of nodes) {
    if (!rows.has(node.tier)) rows.set(node.tier, []);
    rows.get(node.tier).push(node);
    node.py = node.depth;
  }
  for (const row of rows.values()) {
    row.sort((a, b) => a.px - b.px);
    const gap = Math.min(265, (width - 150) / row.length);
    row.forEach((node, i) => {
      node.px = width / 2 + (i - (row.length - 1) / 2) * gap;
    });
  }
  improveOrder([...rows.values()].filter(row => row.length > 1), edges, width, 9000);
}

export function seedBranchPositions(newNodes, edges, width) {
  const branches = new Map();
  const peers = new Map();
  for (const { a, b, kind } of edges) {
    if (kind !== "prerequisite") continue;
    if (!peers.has(a)) peers.set(a, []);
    if (!peers.has(b)) peers.set(b, []);
    peers.get(a).push(b);
    peers.get(b).push(a);
  }
  for (const node of newNodes) {
    const parent = node.parentRef;
    if (!parent) continue;
    if (!branches.has(parent)) branches.set(parent, []);
    branches.get(parent).push(node);
  }
  for (const [parent, row] of branches) {
    const center = node => {
      const links = peers.get(node) ?? [];
      return links.length ? links.reduce((sum, link) => sum + link.px, 0) / links.length : node.px;
    };
    row.sort((a, b) => center(a) - center(b));
    const columns = branchColumns(row.length);
    const gap = Math.min(165, (width - 160) / columns);
    for (let start = 0; start < row.length; start += columns) {
      const group = row.slice(start, start + columns);
      const level = Math.floor(start / columns);
      const half = (group.length - 1) * gap / 2;
      const middle = clamp(parent.px, 80 + half, width - 80 - half);
      group.forEach((node, i) => {
        node.px = middle - half + i * gap;
        node.py = parent.py + 145 + level * 88 + Math.abs(i - (group.length - 1) / 2) * 13;
        node.branchDepth = level * 81;
      });
    }
  }
  const prerequisites = edges.filter(edge => edge.kind === "prerequisite");
  improveOrder([...branches.values()].filter(row => row.length > 1), prerequisites, width,
    Math.min(750, Math.floor(36000 / Math.max(1, prerequisites.length))));
}
