export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

// The river curves through the same world coordinates used by the canvas and nodes.
export function riverHeight(x, width) {
  const u = x / width;
  return 850 - 490 * u + 500 * (u - 0.52) ** 2;
}

// Widths are standard deviations in map coordinates, above and below the midline.
export const upperRiverWidth = 300;
export const lowerRiverWidth = 480;

export function riverLane(offset) {
  return offset / (offset < 0 ? upperRiverWidth : lowerRiverWidth);
}

function contact(a, b, dx, dy, distance, dt, labelRoom, repulsion) {
  const space = a.radius + b.radius + 13;
  if (distance < space) {
    const pressure = (space - distance) * 90 * dt * repulsion;
    a.vx -= dx / distance * pressure / a.mass;
    a.vy -= dy / distance * pressure / a.mass;
    b.vx += dx / distance * pressure / b.mass;
    b.vy += dy / distance * pressure / b.mass;
  }
  const overlapX = a.halfWidth + b.halfWidth + 19 + labelRoom - Math.abs(dx);
  const overlapY = (dy >= 0 ? a.below + b.radius - dy : b.below + a.radius + dy) + 20 + labelRoom;
  if (overlapX <= 0 || overlapY <= 0) return;
  if (overlapX < overlapY * 1.6) {
    const push = Math.sign(dx || 1) * overlapX * 57 * dt * repulsion;
    a.vx -= push / a.mass;
    b.vx += push / b.mass;
  } else {
    const push = Math.sign(dy || 1) * overlapY * 94 * dt * repulsion;
    a.vy -= push / a.mass;
    b.vy += push / b.mass;
  }
}

export function stepLayout(nodes, edges, world, dt, grip, room, dynamics = {}, fluidVelocity) {
  const { spring = 1, repulsion = 1, drag = 1, buoyancy = 1, drift = 0 } = dynamics;
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j];
      const dx = b.px - a.px || (b.py === a.py ? 0.25 : 0);
      const dy = b.py - a.py;
      if (Math.abs(dx) > 288 || Math.abs(dy) > 250) continue;
      const distance = Math.max(0.25, Math.hypot(dx, dy));
      const labelRoom = room?.primary.has(a) && room.primary.has(b) ? 16 * room.strength : 0;
      contact(a, b, dx, dy, distance, dt, labelRoom, repulsion);
      const isLargePair = Math.min(a.radius, b.radius) >= 19;
      const reach = Math.min(190, Math.max(a.radius, b.radius) * 5);
      const nearby = Math.max(0, 1 - distance / reach);
      const attract = isLargePair ? 0 : nearby * Math.max(0, Math.max(a.radius, b.radius) - 16) * 1.9;
      const repel = repulsion * 120 * Math.max(0, 1 - distance / 232) ** 2;
      const force = (attract - repel) * dt;
      a.vx += dx / distance * force / a.mass;
      a.vy += dy / distance * force / a.mass;
      b.vx -= dx / distance * force / b.mass;
      b.vy -= dy / distance * force / b.mass;
    }
  }

  for (const { a, b, kind } of edges) {
    const dx = b.px - a.px;
    const dy = b.py - a.py;
    const distance = Math.max(1, Math.hypot(dx, dy));
    const branch = kind === "branch";
    const rest = a.radius + b.radius + (branch ? 156 : 221);
    const extending = ((b.vx - a.vx) * dx + (b.vy - a.vy) * dy) / distance;
    const elastic = clamp(distance - rest, -90, 640) * spring * (branch ? 4.4 : 2.35);
    const force = (elastic + extending * 0.55 * Math.sqrt(spring)) * dt;
    const slack = branch ? 65 : 83 + (a.halfWidth + b.halfWidth) * 0.24;
    const stretch = Math.max(0, Math.abs(dx) - slack);
    const lateral = Math.sign(dx) * 225 * Math.tanh(stretch / 180) * dt * spring;
    a.vx += (dx / distance * force + lateral) / a.mass;
    b.vx -= (dx / distance * force + lateral) / b.mass;
    a.vy += dy / distance * force / a.mass;
    b.vy -= dy / distance * force / b.mass;
    // A short, one-sided restoring force keeps directed dependencies readable.
    if (kind === "association") continue;
    const order = Math.max(0, (branch ? 65 : 22) - dy) * dt * (branch ? 5 : 1.15);
    a.vy -= order / a.mass;
    b.vy += order / b.mass;
  }

  for (const node of nodes) {
    const mediumDensity = 1 + node.py / 560;
    const objectDensity = 1 + (node.depth + node.level * 153 + (node.branchDepth ?? 0) + (node.radius - 18) * 1.1) / 560;
    const dragRate = drag * (3.8 + 1.2 * clamp(node.py / 1000, 0, 1));
    const [flowX, flowY] = fluidVelocity ? fluidVelocity(node) : [0, 0];
    const mobility = 1 / (1 + (node.radius / 18) ** 3);
    const noise = drift * 112 * Math.sqrt(dt) * mobility;
    const decay = Math.exp(-2.8 * dt);
    node.noiseX = (node.noiseX ?? 0) * decay + (Math.random() - 0.5) * noise;
    node.noiseY = (node.noiseY ?? 0) * decay + (Math.random() - 0.5) * noise;
    // Shared soft bounds keep disconnected nodes reachable after long sessions.
    const bank = clamp(node.px, 85, world.width - 85);
    const verticalBank = clamp(node.py, 30, world.height - 30);
    // Linear drag acts on relative velocity. The ambient current occupies the
    // immersed fraction of a node and the surrounding medium damps its motion.
    const immersed = mobility * mobility;
    let ax = dragRate * (flowX * immersed - node.vx) + node.noiseX + (bank - node.px) * 6;
    let ay = dragRate * (flowY * immersed - node.vy) + node.noiseY
      + buoyancy * 3250 * (objectDensity - mediumDensity) + (verticalBank - node.py) * 6;
    if (room && room.strength > 0 && !room.branch.has(node) && grip?.node !== node) {
      const nearby = room.primary.has(node);
      const padding = nearby ? 17 : 67;
      const dx = (node.px - room.x) / (room.width + padding + node.halfWidth * 0.24);
      const dy = (node.py - room.y) / (room.height + padding * 0.72 + node.radius);
      const distance = Math.hypot(dx, dy);
      if (distance < 1) {
        const pressure = (1 - distance) ** 1.45 * room.strength * (nearby ? 380 : 670);
        const side = Math.tanh(dx * 6) || Math.sign(node.px - world.width / 2) || 1;
        ax += side * pressure;
        ay += Math.tanh(dy * 4) * pressure * 0.27;
      }
    }
    if (grip?.node === node) {
      ax += 320 * (grip.x - node.px) - 28 * node.vx;
      ay += 320 * (grip.y - node.py) - 28 * node.vy;
    }
    node.vx = clamp(node.vx + ax * dt, -2100, 2100);
    node.vy = clamp(node.vy + ay * dt, -2100, 2100);
    node.px += node.vx * dt;
    node.py += node.vy * dt;
  }
}
