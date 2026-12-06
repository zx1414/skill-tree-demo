export function branchColumns(count) {
  return count <= 4 ? count : Math.ceil(Math.sqrt(count * 1.75));
}

export function branchScope(selection, nodes, edges, time, previous) {
  let anchor = selection;
  while (anchor && !anchor.open) anchor = anchor.parentRef;
  if (!anchor) return null;
  const branch = new Set(nodes.filter(node => {
    for (let parent = node; parent; parent = parent.parentRef) {
      if (parent === anchor) return true;
    }
    return false;
  }));
  const primary = new Set(branch);
  const linked = new Set();
  const addPath = node => {
    for (let parent = node; parent; parent = parent.parentRef) primary.add(parent);
  };
  addPath(anchor);
  for (const { a, b, kind } of edges) {
    if (kind === "branch" || branch.has(a) === branch.has(b)) continue;
    const other = branch.has(a) ? b : a;
    linked.add(other);
    addPath(other);
  }
  const children = nodes.filter(node => node.parentRef === anchor);
  return { anchor, branch, primary, linked, children, since: previous?.anchor === anchor ? previous.since : time };
}

export function branchRoom(scope, time, immediate) {
  if (!scope?.children.length) return null;
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const child of scope.children) {
    left = Math.min(left, child.px - child.halfWidth);
    right = Math.max(right, child.px + child.halfWidth);
    top = Math.min(top, child.py - child.radius);
    bottom = Math.max(bottom, child.py + child.below);
  }
  const phase = immediate ? 1 : Math.min(1, Math.max(0, (time - scope.since) / 0.48));
  const strength = phase * phase * (3 - 2 * phase);
  return {
    branch: scope.branch,
    primary: scope.primary,
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    width: (right - left) / 2,
    height: (bottom - top) / 2,
    strength,
  };
}
