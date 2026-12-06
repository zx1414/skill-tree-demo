import { createFlow, FLOW_STEP } from "./flow.js";
import { riverHeight, upperRiverWidth, lowerRiverWidth } from "./forces.js";

function random(seed) {
  let state = seed;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function paintMatter(target, width, height) {
  const texture = document.createElement("canvas");
  texture.width = 230;
  texture.height = 158;
  const painter = texture.getContext("2d");
  const pixels = painter.createImageData(texture.width, texture.height);
  const seed = random(60813);
  const noise = Array.from({ length: 128 * 128 }, () => seed());
  const at = (x, y) => noise[(x & 127) + (y & 127) * 128];
  function sample(x, y) {
    const left = Math.floor(x);
    const top = Math.floor(y);
    let u = x - left;
    let v = y - top;
    u = u * u * (3 - 2 * u);
    v = v * v * (3 - 2 * v);
    const a = at(left, top) * (1 - u) + at(left + 1, top) * u;
    const b = at(left, top + 1) * (1 - u) + at(left + 1, top + 1) * u;
    return a * (1 - v) + b * v;
  }
  for (let y = 0; y < texture.height; y++) {
    for (let x = 0; x < texture.width; x++) {
      const u = x / texture.width;
      const v = y / texture.height;
      const bend = 0.085 * Math.sin(u * 6.3 + v * 3.1);
      const ribbon = v + 0.62 * u + bend;
      const broad = sample(2 + u * 3, 14 + ribbon * 7);
      const folds = sample(20 + u * 9, 32 + ribbon * 20 + broad * 2);
      const dust = sample(34 + u * 29, 47 + ribbon * 67 + folds * 3);
      const density = Math.max(0, broad * 0.64 + folds * 0.29 + dust * 0.07 - 0.14);
      const i = (y * texture.width + x) * 4;
      pixels.data[i] = 12 + density * 39;
      pixels.data[i + 1] = 8 + density * 19;
      pixels.data[i + 2] = 23 + density * 59;
      pixels.data[i + 3] = 255;
    }
  }
  painter.putImageData(pixels, 0, 0);
  target.drawImage(texture, 0, 0, width, height);
}

export function createRiver(canvas) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return { resize() {}, draw() {}, resetWallVelocity() {} };
  const sky = document.createElement("canvas");
  const stars = sky.getContext("2d");
  let width = 1;
  let height = 1;
  let ratio = 1;
  let lastPaint = -Infinity;
  const sample = random(73108);
  const surface = document.createElement("canvas");
  const surfaceContext = surface.getContext("2d");
  const shadow = document.createElement("canvas");
  const shadowContext = shadow.getContext("2d");
  let flow, pixels, shadowPixels;
  let previousTime = 0, remainder = 0;
  const tones = ["#b5b0dd", "#899ebf", "#8bc2c9", "#bad5e7"];
  let moteColors;
  const trail = 15;
  const motes = Array.from({ length: 3900 }, (_, i) => ({
    x: 0, y: 0, age: 0, shade: i % tones.length,
    path: new Float32Array(trail * 2),
  }));
  let head = 0;

  function spawn(mote, worldWidth, initial) {
    const x = initial ? 1 + sample() * (flow.cols - 3) : 1;
    const wx = flow.left + x * flow.cell;
    const center = riverHeight(wx, worldWidth);
    // Sample the same cross-section as the dye, both initially and at the inlet.
    // Reject out-of-domain samples so particles never pile up on a grid boundary.
    const lowerShare = lowerRiverWidth / (upperRiverWidth + lowerRiverWidth);
    let y;
    do {
      const bank = sample() < lowerShare ? lowerRiverWidth : -upperRiverWidth;
      const normal = Math.sqrt(-2 * Math.log(1 - sample())) * Math.cos(2 * Math.PI * sample());
      y = (center + Math.abs(normal) * bank - flow.top) / flow.cell;
    } while (y < 1 || y >= flow.rows - 2);
    mote.x = x;
    mote.y = y;
    mote.age = 0;
  }

  function displaceMote(mote, x, y) {
    for (let radius = 1; radius <= 4; radius++) {
      for (const [dx, dy] of [[0, -radius], [0, radius], [-radius, 0], [radius, 0]]) {
        const nextX = x + dx;
        const nextY = y + dy;
        if (nextX < 1 || nextX >= flow.cols - 2 || nextY < 1 || nextY >= flow.rows - 2) continue;
        if (!flow.solid[nextX + flow.cols * nextY]) {
          mote.x = nextX;
          mote.y = nextY;
          mote.age = 0;
          return true;
        }
      }
    }
    return false;
  }

  function moveMotes(worldWidth) {
    head = (head + 1) % trail;
    for (const mote of motes) {
      const x = Math.round(mote.x);
      const y = Math.round(mote.y);
      const i = x + flow.cols * y;
      if (flow.solid[i]) {
        if (!displaceMote(mote, x, y)) spawn(mote, worldWidth, true);
      } else {
        const nextX = mote.x + flow.u[i];
        const nextY = mote.y + flow.v[i];
        const j = Math.round(nextX) + flow.cols * Math.round(nextY);
        if (!flow.solid[j]) {
          mote.x = nextX;
          mote.y = nextY;
        }
        if (mote.x >= flow.cols - 2 || mote.x < 0.5 || mote.y < 1 || mote.y >= flow.rows - 2) {
          spawn(mote, worldWidth, false);
        }
      }
      mote.path[2*head] = mote.x;
      mote.path[2*head+1] = mote.y;
      mote.age = Math.min(trail, mote.age + 1);
    }
  }

  function resize(w, h, dpr) {
    width = Math.max(1, w);
    height = Math.max(1, h);
    ratio = Math.min(1.35, dpr, Math.sqrt(1350000 / (width * height)));
    sky.width = canvas.width = Math.max(1, Math.round(width * ratio));
    sky.height = canvas.height = Math.max(1, Math.round(height * ratio));
    paintMatter(stars, sky.width, sky.height);
    const next = random(68187);
    for (const [x, y, size, tint] of [
      [0.18, 0.17, 0.52, "73,59,106"],
      [0.83, 0.71, 0.60, "86,55,116"],
      [0.58, 0.47, 0.41, "39,83,90"],
    ]) {
      const cx = x * sky.width;
      const cy = y * sky.height;
      const fog = stars.createRadialGradient(cx, cy, 0, cx, cy, sky.width * size);
      fog.addColorStop(0, `rgba(${tint},0.12)`);
      fog.addColorStop(1, `rgba(${tint},0)`);
      stars.fillStyle = fog;
      stars.fillRect(0, 0, sky.width, sky.height);
    }
    const count = Math.min(680, Math.round(width * height / 1600));
    for (let i = 0; i < count; i++) {
      const x = next() * sky.width;
      const y = next() * sky.height;
      const strength = next() ** 3.8;
      const dot = (0.38 + strength * 0.88) * ratio;
      stars.fillStyle = `rgba(195,218,244,${0.08 + strength * 0.53})`;
      stars.beginPath();
      stars.arc(x, y, dot * 0.65, 0, Math.PI * 2);
      stars.fill();
      if (strength > 0.96) {
        stars.fillStyle = "#b9d2ed35";
        stars.fillRect(x - 2.3 * dot, y - dot * 0.16, 4.6 * dot, dot * 0.32);
        stars.fillRect(x - dot * 0.16, y - 2.3 * dot, dot * 0.32, 4.6 * dot);
      }
    }
    lastPaint = -Infinity;
  }

  function draw(time, camera, nodes, world, force = false, dynamics = {}) {
    if (!world) return;
    // A zero current leaves diffusion and sediment settling active.
    remainder = Math.min(remainder + Math.max(0, time - previousTime), FLOW_STEP * 3);
    previousTime = time;
    if (!force && time - lastPaint < FLOW_STEP) return;
    lastPaint = time;
    const first = !flow;
    if (first) {
      flow = createFlow(world.width, dynamics.flowSpeed);
      surface.width = shadow.width = flow.cols;
      surface.height = shadow.height = flow.rows;
      moteColors = tones.map(tone => {
        const gradient = ctx.createLinearGradient(0, 0, flow.cols - 1, 0);
        gradient.addColorStop(0, tone + "00");
        gradient.addColorStop(0.13, tone);
        gradient.addColorStop(0.87, tone);
        gradient.addColorStop(1, tone + "00");
        return gradient;
      });
      pixels = surfaceContext.createImageData(flow.cols, flow.rows);
      shadowPixels = shadowContext.createImageData(flow.cols, flow.rows);
      for (const mote of motes) spawn(mote, world.width, true);
    }
    let changed = first;
    while (remainder >= FLOW_STEP) {
      flow.step(nodes, dynamics);
      moveMotes(world.width);
      remainder -= FLOW_STEP;
      changed = true;
    }
    if (changed) {
      flow.paint(pixels.data, shadowPixels.data);
      surfaceContext.putImageData(pixels, 0, 0);
      shadowContext.putImageData(shadowPixels, 0, 0);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(sky, 0, 0);
    const scale = camera.scale * ratio;
    ctx.setTransform(scale, 0, 0, scale, camera.x * ratio, camera.y * ratio);
    ctx.drawImage(surface, flow.left-flow.cell/2, flow.top-flow.cell/2,
      flow.cols*flow.cell, flow.rows*flow.cell);
    ctx.translate(flow.left, flow.top);
    ctx.scale(flow.cell, flow.cell);
    ctx.lineCap = "round";
    ctx.lineWidth = 0.95 / (flow.cell * Math.max(0.55, camera.scale));
    ctx.globalAlpha = 0.60;
    for (let shade = 0; shade < tones.length; shade++) {
      ctx.strokeStyle = moteColors[shade];
      ctx.beginPath();
      for (let i = shade; i < motes.length; i += tones.length) {
        const mote = motes[i];
        if (!mote.age) {
          ctx.moveTo(mote.x, mote.y);
          ctx.lineTo(mote.x + 0.12, mote.y);
          continue;
        }
        let slot = (head - mote.age + 1 + trail) % trail;
        ctx.moveTo(mote.path[2*slot], mote.path[2*slot+1]);
        for (let count = 1; count < mote.age; count += 3) {
          slot = (head - mote.age + 1 + count + trail) % trail;
          ctx.lineTo(mote.path[2*slot], mote.path[2*slot+1]);
        }
        ctx.lineTo(mote.x, mote.y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.drawImage(shadow, -0.5, -0.5);
  }

  return {
    resize, draw,
    velocityAt: node => flow?.velocityAt(node) ?? [0, 0],
    resetWallVelocity: () => flow?.resetWallVelocity(),
  };
}
