const subjectHue = {
  math: 260,
  circuits: 172,
  computing: 321,
  chemistry: 76,
  humanities: 28,
  biology: 132,
};

const radians = Math.PI / 180;
const wrapHue = hue => (hue % 360 + 360) % 360;

function mixedHue(anchor, peers, influence) {
  if (!peers.length) return anchor;
  const weightSum = peers.reduce((sum, [, weight]) => sum + weight, 0);
  let x = (1 - influence) * Math.cos(anchor * radians);
  let y = (1 - influence) * Math.sin(anchor * radians);
  for (const [hue, weight] of peers) {
    const share = influence * weight / weightSum;
    x += share * Math.cos(hue * radians);
    y += share * Math.sin(hue * radians);
  }
  return wrapHue(Math.atan2(y, x) / radians);
}

function distanceSquared(a, b) {
  return (a.lightness - b.lightness) ** 2 + (a.a - b.a) ** 2 + (a.b - b.b) ** 2;
}

function chooseColor(hue, course, allocated) {
  const spacing = course ? 0.11 : 0.066;
  let best;
  let bestScore = -Infinity;
  // Keep the hue near its graph-derived target while spreading shades in OKLab.
  for (const offset of [0, -1, 1, -2, 2, -3, 3]) {
    const candidateHue = Number(wrapHue(hue + offset * (course ? 12 : 9)).toFixed(2));
    const x = Math.cos(candidateHue * radians);
    const y = Math.sin(candidateHue * radians);
    for (const lightness of [0.72, 0.66, 0.78, 0.62, 0.82]) {
      for (const chroma of [0.145, 0.175, 0.11]) {
        const candidate = { hue: candidateHue, lightness, a: x * chroma, b: y * chroma };
        let nearest = spacing ** 2;
        for (const color of allocated.values()) {
          nearest = Math.min(nearest, distanceSquared(candidate, color));
        }
        if (nearest < 1e-10) continue;
        const score = Math.sqrt(nearest) - Math.abs(offset) * 0.008
          - Math.abs(lightness - 0.72) * 0.26 - Math.abs(chroma - 0.145) * 0.22;
        if (score <= bestScore) continue;
        bestScore = score;
        best = { ...candidate, css: `oklch(${lightness} ${chroma} ${candidateHue})` };
      }
    }
  }

  // Dense branches can exhaust a common set of shades. Retain the branch hue
  // and find the next unused lightness on a finer grid.
  if (!best) {
    let lightness = 0.7201;
    const chroma = 0.145;
    const a = Math.cos(hue * radians) * chroma;
    const b = Math.sin(hue * radians) * chroma;
    while ([...allocated.values()].some(color => distanceSquared({ lightness, a, b }, color) < 1e-10)) {
      lightness += 0.0001;
    }
    best = { hue, lightness, a, b, css: `oklch(${lightness} ${chroma} ${hue})` };
  }
  return best;
}

export function buildNodePalette(nodes, courseOf, connections) {
  const courses = [...nodes.values()].filter(node => node.kind === "course");
  const coursePeers = new Map(courses.map(({ id }) => [id, new Map()]));
  const nodePeers = new Map();
  const fields = new Map();

  function relate(peers, id, other, weight) {
    if (!peers.has(id)) peers.set(id, new Map());
    const neighbors = peers.get(id);
    neighbors.set(other, Math.max(weight, neighbors.get(other) ?? 0));
  }

  for (const course of courses) {
    if (!fields.has(course.field)) fields.set(course.field, []);
    fields.get(course.field).push(course.id);
  }
  const anchors = new Map();
  for (const [field, ids] of fields) {
    const center = subjectHue[field] ?? 205;
    ids.sort().forEach((id, index) => {
      const offset = ids.length > 1 ? 48 * (index / (ids.length - 1) - 0.5) : 0;
      anchors.set(id, wrapHue(center + offset));
    });
  }

  for (const [a, b, kind] of connections) {
    if (a === b || !nodes.has(a) || !nodes.has(b)) continue;
    const weight = kind === "association" ? 0.65 : 1;
    relate(nodePeers, a, b, weight);
    relate(nodePeers, b, a, weight);
    const first = courseOf.get(a)?.id;
    const second = courseOf.get(b)?.id;
    if (first === second || !coursePeers.has(first) || !coursePeers.has(second)) continue;
    relate(coursePeers, first, second, weight);
    relate(coursePeers, second, first, weight);
  }

  const courseHues = new Map();
  for (const [id, peers] of coursePeers) {
    const hues = [...peers].map(([peer, weight]) => [anchors.get(peer), weight]);
    courseHues.set(id, mixedHue(anchors.get(id), hues, 0.33));
  }

  const allocated = new Map();
  for (const { id } of courses) allocated.set(id, chooseColor(courseHues.get(id), true, allocated));
  function assign(node) {
    if (allocated.has(node.id)) return allocated.get(node.id);
    const parent = nodes.get(node.parent);
    const root = courseOf.get(node.id)?.id;
    const base = courseHues.get(root) ?? 205;
    const parentHue = parent ? assign(parent).hue : base;
    const nearby = [...(nodePeers.get(node.id) ?? [])].map(([id, weight]) => [
      courseHues.get(courseOf.get(id)?.id) ?? base, weight,
    ]);
    const hue = mixedHue(parentHue, nearby, 0.24);
    const color = chooseColor(hue, false, allocated);
    allocated.set(node.id, color);
    return color;
  }
  for (const node of nodes.values()) assign(node);
  return new Map([...allocated].map(([id, color]) => [id, color.css]));
}
