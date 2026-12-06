import { clamp, riverHeight, riverLane } from "./forces.js";

// Low-Mach, two-dimensional D2Q9 fluid with two transported concentrations.
// Grid spacing and timestep are fixed. Velocities and transport coefficients below
// use lattice units (cells per step and squared cells per step).
export const FLOW_STEP = 1 / 45;
const cell = 10;
const directionsX = [0, 1, 0, -1, 0, 1, -1, -1, 1];
const directionsY = [0, 0, 1, 0, -1, 1, 1, -1, -1];
const opposite = [0, 3, 4, 1, 2, 7, 8, 5, 6];
const weights = [4 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 9, 1 / 36, 1 / 36, 1 / 36, 1 / 36];
const velocityLimit = 0.17;
const sedimentExtinction = 32;
const settling = Math.exp(-0.018);
const resuspensionThreshold = 0.0011;

function equilibrium(k, rho, u, v, uSquared = u * u + v * v) {
  const dot = directionsX[k] * u + directionsY[k] * v;
  return weights[k] * rho * (1 + 3 * dot + 4.5 * dot * dot - 1.5 * uSquared);
}

function incoming(lane, phase) {
  const variation = 0.5 + 0.5 * Math.sin(lane * 18 + phase + 1.4 * Math.sin(lane * 7 - phase * 0.5));
  return (0.25 + 0.75 * variation ** 2) * Math.exp(-0.5 * lane * lane);
}

export function createFlow(worldWidth, initialSpeed = 1) {
  const left = -324;
  const top = -360;
  const cols = Math.ceil((worldWidth - 2 * left) / cell);
  const rows = 280;
  const size = rows * cols;
  let populations = new Float32Array(size * 9);
  let next = new Float32Array(size * 9);
  let solid = new Uint8Array(size);
  let previousSolid = new Uint8Array(size);
  const wallU = new Float32Array(size);
  const wallV = new Float32Array(size);
  const u = new Float32Array(size);
  const v = new Float32Array(size);
  const inletU = new Float32Array(size);
  const inletV = new Float32Array(size);
  const lanes = new Float32Array(size);
  const rim = new Float32Array(size);
  const pigment = new Float32Array(size);
  const sediment = new Float32Array(size);
  const nextPigment = new Float32Array(size);
  const nextSediment = new Float32Array(size);
  const offsets = directionsX.map((cx, k) => cx + directionsY[k] * cols);
  const faces = [1, cols, -1, -cols];
  const pdf = new Float64Array(9);
  let wallCells = [];
  let wallPositions = new Map();
  let dyePhase = 0;

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const i = x + cols * y;
      const wx = left + x * cell;
      const lane = riverLane(top + y * cell - riverHeight(wx, worldWidth));
      lanes[i] = lane;
      pigment[i] = incoming(lane, wx * 0.0028);
      inletU[i] = 0.004 + 0.036 * Math.exp(-0.5 * lane * lane);
      inletV[i] = inletU[i] * clamp((-490 + 1000 * (wx / worldWidth - 0.52)) / worldWidth, -0.7, 0.7);
      u[i] = inletU[i] * initialSpeed;
      v[i] = inletV[i] * initialSpeed;
      rim[i] = clamp(Math.min(x, cols - 1 - x) / (cols * 0.13), 0, 1)
        * clamp(Math.min(y, rows - 1 - y) / 12, 0, 1);
      for (let k = 0; k < 9; k++) populations[i * 9 + k] = equilibrium(k, 1, u[i], v[i]);
    }
  }

  function nearbyFluid(i, stableOnly = false) {
    const available = j => !solid[j] && (!stableOnly || !previousSolid[j]);
    const neighbors = faces.map(offset => i + offset).filter(available);
    if (neighbors.length) return neighbors;

    const x = i % cols;
    const y = Math.floor(i / cols);
    for (let reach = 2; reach < Math.max(cols, rows); reach++) {
      if (x - reach >= 0 && available(i - reach)) neighbors.push(i - reach);
      if (x + reach < cols && available(i + reach)) neighbors.push(i + reach);
      if (y - reach >= 0 && available(i - reach * cols)) neighbors.push(i - reach * cols);
      if (y + reach < rows && available(i + reach * cols)) neighbors.push(i + reach * cols);
      if (neighbors.length) break;
    }
    return neighbors;
  }

  function markWalls(nodes) {
    const oldCells = wallCells;
    wallCells = [];
    const oldMask = previousSolid;
    previousSolid = solid;
    solid = oldMask;
    solid.fill(0);
    const positions = new Map();
    for (const { id, px, py, radius } of nodes) {
      const old = wallPositions.get(id);
      const du = old ? clamp((px - old.x) / cell, -0.075, 0.075) : 0;
      const dv = old ? clamp((py - old.y) / cell, -0.075, 0.075) : 0;
      positions.set(id, { x: px, y: py });
      const cx = (px - left) / cell;
      const cy = (py - top) / cell;
      const r = radius / cell;
      for (let y = Math.max(1, Math.ceil(cy - r)); y <= Math.min(rows - 2, cy + r); y++) {
        for (let x = Math.max(1, Math.ceil(cx - r)); x <= Math.min(cols - 2, cx + r); x++) {
          if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
          const i = y * cols + x;
          if (!solid[i]) wallCells.push(i);
          solid[i] = 1;
          wallU[i] = du;
          wallV[i] = dv;
        }
      }
    }
    wallPositions = positions;

    // Transfer suspended material when a moving boundary exchanges solid and fluid cells.
    for (const i of wallCells) {
      if (previousSolid[i]) continue;
      const open = nearbyFluid(i);
      if (open.length) {
        for (const j of open) {
          pigment[j] += pigment[i] / open.length;
          sediment[j] += sediment[i] / open.length;
        }
      }
      pigment[i] = 0;
      sediment[i] = 0;
    }
    for (const i of oldCells) {
      if (solid[i]) continue;
      const open = nearbyFluid(i, true);
      let ux = 0, vy = 0;
      for (const j of open) {
        const dye = pigment[j] / (open.length + 1);
        const dust = sediment[j] / (open.length + 1);
        pigment[j] -= dye;
        sediment[j] -= dust;
        pigment[i] += dye;
        sediment[i] += dust;
        ux += u[j] / open.length;
        vy += v[j] / open.length;
      }
      for (let k = 0; k < 9; k++) populations[i * 9 + k] = equilibrium(k, 1, ux, vy);
    }
  }

  function step(nodes, { flowSpeed = 1, fluidViscosity = 1, diffusivity = 1 } = {}) {
    markWalls(nodes);
    const viscosity = 0.09 * fluidViscosity;
    const diffusion = 0.055 * diffusivity;
    const omega = 1 / (0.5 + 3 * viscosity);
    const forcing = 1 - 0.5 * omega;
    dyePhase -= flowSpeed * 0.003;

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        const base = i * 9;
        if (solid[i] || !x || !y || y === rows - 1) {
          const ux = u[i] = solid[i] ? wallU[i] : inletU[i] * flowSpeed;
          const vy = v[i] = solid[i] ? wallV[i] : inletV[i] * flowSpeed;
          for (let k = 0; k < 9; k++) next[base + k] = equilibrium(k, 1, ux, vy);
          continue;
        }
        if (x === cols - 1) {
          u[i] = u[i - 1];
          v[i] = v[i - 1];
          for (let k = 0; k < 9; k++) next[base + k] = next[base - 9 + k];
          continue;
        }

        let rho = 0, mx = 0, my = 0;
        for (let k = 0; k < 9; k++) {
          const from = i - offsets[k];
          const f = solid[from]
            ? populations[base + opposite[k]] + 6 * weights[k] * (directionsX[k] * wallU[from] + directionsY[k] * wallV[from])
            : populations[from * 9 + k];
          pdf[k] = f;
          rho += f;
          mx += f * directionsX[k];
          my += f * directionsY[k];
        }

        // A distributed body force drives the curved current. Apply it with the
        // second-order lattice forcing term and the half-step momentum correction.
        const fx = 0.042 * (rho * inletU[i] * flowSpeed - mx);
        const fy = 0.042 * (rho * inletV[i] * flowSpeed - my);
        const ux = u[i] = clamp((mx + 0.5 * fx) / rho, -velocityLimit, velocityLimit);
        const vy = v[i] = clamp((my + 0.5 * fy) / rho, -velocityLimit, velocityLimit);
        const speedSquared = ux * ux + vy * vy;
        for (let k = 0; k < 9; k++) {
          const cx = directionsX[k];
          const cy = directionsY[k];
          const dot = cx * ux + cy * vy;
          const force = weights[k] * forcing * ((3 * (cx - ux) + 9 * dot * cx) * fx
            + (3 * (cy - vy) + 9 * dot * cy) * fy);
          next[base + k] = pdf[k] + omega * (equilibrium(k, rho, ux, vy, speedSquared) - pdf[k]) + force;
        }
      }
    }

    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const i = y * cols + x;
        if (solid[i]) {
          nextPigment[i] = nextSediment[i] = 0;
          continue;
        }
        if (!x || !y || y === rows - 1) {
          nextPigment[i] = incoming(lanes[i], (left + x * cell) * 0.0028 + dyePhase);
          nextSediment[i] = 0;
          continue;
        }
        if (x === cols - 1) {
          nextPigment[i] = nextPigment[i - 1];
          nextSediment[i] = nextSediment[i - 1];
          continue;
        }

        let remaining = 1, dye = 0, dust = 0, wallStress = 0;
        // Donor-cell advection across shared faces. Solid faces transmit shear
        // and are impermeable to both concentrations.
        for (let face = 0; face < 4; face++) {
          const j = i + faces[face];
          const horizontal = face % 2 === 0;
          if (solid[j]) {
            const slip = horizontal ? v[i] - wallV[j] : u[i] - wallU[j];
            wallStress += 2 * viscosity * Math.abs(slip);
            continue;
          }
          const normal = 0.5 * (horizontal ? u[i] + u[j] : v[i] + v[j]);
          const outward = face < 2 ? normal : -normal;
          remaining -= Math.max(0, outward);
          const inward = Math.max(0, -outward);
          dye += inward * pigment[j];
          dust += inward * sediment[j];
        }
        nextPigment[i] = remaining * pigment[i] + dye;
        const entrained = 1.1 * Math.max(0, wallStress - resuspensionThreshold);
        nextSediment[i] = remaining * sediment[i] + dust + entrained;
      }
    }

    // Split diffusion from advection so each explicit update stays positive at
    // the settings limits. With D <= 0.22, four open faces retain at least 12%.
    for (let y = 1; y < rows - 1; y++) {
      for (let x = 1; x < cols - 1; x++) {
        const i = y * cols + x;
        let openFaces = 0, dye = 0, dust = 0;
        if (!solid[i]) {
          for (const offset of faces) {
            const j = i + offset;
            if (solid[j]) continue;
            openFaces++;
            dye += nextPigment[j];
            dust += nextSediment[j];
          }
        }
        const retained = 1 - openFaces * diffusion;
        pigment[i] = retained * nextPigment[i] + diffusion * dye;
        sediment[i] = (retained * nextSediment[i] + diffusion * dust) * settling;
      }
      const inlet = y * cols;
      const outlet = inlet + cols - 1;
      pigment[inlet] = nextPigment[inlet];
      sediment[inlet] = nextSediment[inlet];
      pigment[outlet] = pigment[outlet - 1];
      sediment[outlet] = sediment[outlet - 1];
    }
    for (let x = 0; x < cols; x++) {
      const bottom = size - cols + x;
      pigment[x] = nextPigment[x];
      pigment[bottom] = nextPigment[bottom];
      sediment[x] = nextSediment[x];
      sediment[bottom] = nextSediment[bottom];
    }
    [populations, next] = [next, populations];
  }

  function velocityAt({ px, py, radius }) {
    const x = (px - left) / cell;
    const y = (py - top) / cell;
    const reach = radius / cell + 1.4;
    let vx = 0, vy = 0, count = 0;
    for (let k = 1; k < 9; k++) {
      const j = Math.round(x + directionsX[k] * reach);
      const l = Math.round(y + directionsY[k] * reach);
      if (j < 0 || j >= cols || l < 0 || l >= rows) continue;
      const i = l * cols + j;
      if (solid[i]) continue;
      vx += u[i];
      vy += v[i];
      count++;
    }
    const scale = count ? cell / (count * FLOW_STEP) : 0;
    return [vx * scale, vy * scale];
  }

  function paint(water, shadow) {
    for (let i = 0; i < size; i++) {
      const offset = i * 4;
      water[offset] = 76;
      water[offset + 1] = 101 + 30 * Math.min(1, pigment[i]);
      water[offset + 2] = 148;
      water[offset + 3] = 255 * Math.min(0.95, pigment[i] * 0.77) * rim[i];
      // Draw optical extinction after the tracers so bright streaks dim with
      // the water as the suspended sediment concentration rises.
      shadow[offset] = 4;
      shadow[offset + 1] = 3;
      shadow[offset + 2] = 9;
      shadow[offset + 3] = 250 * (1 - Math.exp(-sedimentExtinction * sediment[i])) * rim[i];
    }
  }

  return {
    step, paint, velocityAt, cols, rows, cell, left, top, u, v,
    resetWallVelocity() { wallPositions.clear(); },
    get solid() { return solid; },
    get sediment() { return sediment; },
  };
}
