import { GameRegistry } from './registry.js';

export const WORLD_SIZES = [
  { w: 32, h: 32, label: '32×32' },
  { w: 64, h: 64, label: '64×64' },
  { w: 94, h: 94, label: '94×94' },
  { w: 128, h: 128, label: '128×128' },
  { w: 192, h: 192, label: '192×192' },
  { w: 256, h: 256, label: '256×256' },
  { w: 512, h: 512, label: '512×512' },
  { w: 1024, h: 1024, label: '1024×1024' }
];

export function generateDeposits(width, height, seed = 1337) {
  const deposits = new Array(width * height).fill(null);
  const resources = GameRegistry.getAllResources().filter(r => r.depositType);
  if (resources.length === 0) return deposits;

  let state = seed >>> 0;
  const rand = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };

  const clusterCount = Math.max(4, Math.min(260, Math.floor((width * height) / 180)));

  for (let i = 0; i < clusterCount; i++) {
    const res = resources[Math.floor(rand() * resources.length)];
    const cx = Math.floor(rand() * width);
    const cy = Math.floor(rand() * height);
    const radius = 2 + Math.floor(rand() * 3);

    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        const distSq = dx * dx + dy * dy;
        if (distSq <= radius * radius && rand() > 0.25) {
          deposits[ny * width + nx] = res.depositType;
        }
      }
    }
  }

  return deposits;
}

export function populateInitialTrees(map, treeDefId = 'tree', seed = 9001) {
  const treeDef = GameRegistry.getBuilding(treeDefId);
  if (!treeDef || !map) return;

  let state = seed >>> 0;
  const rand = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };

  const ts = map.tileSize || 8;
  const pxW = (treeDef.width || 1) * ts;
  const pxH = (treeDef.height || 1) * ts;
  const totalCells = map.width * map.height;

  // Ограничиваем число стартовых деревьев на больших мирах, чтобы не перегружать рендер и память
  const maxTrees = Math.min(450, Math.max(12, Math.floor(totalCells / 280)));
  const groveCount = Math.max(2, Math.min(90, Math.floor(maxTrees / 6)));
  const usedTreeCells = new Uint8Array(totalCells);

  let placedCount = 0;

  for (let g = 0; g < groveCount && placedCount < maxTrees; g++) {
    const gx = Math.floor(rand() * map.width);
    const gy = Math.floor(rand() * map.height);
    const spread = 2 + Math.floor(rand() * 4);
    const tries = 6 + Math.floor(rand() * 8);

    for (let t = 0; t < tries && placedCount < maxTrees; t++) {
      const tx = gx + Math.floor((rand() * 2 - 1) * spread);
      const ty = gy + Math.floor((rand() * 2 - 1) * spread);
      if (rand() < 0.35) continue;
      if (tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) continue;

      const idx = ty * map.width + tx;
      if (usedTreeCells[idx] || map.deposits[idx] || map.roads[idx] === 1 || map.grid[idx]) continue;

      usedTreeCells[idx] = 1;
      const pxX = tx * ts;
      const pxY = ty * ts;
      const cx = pxX + pxW * 0.5;
      const cy = pxY + pxH * 0.5;
      const r = Math.max(1, Math.min(pxW, pxH) * 0.36);

      map.buildings.push({
        uid: map.nextUid++,
        defId: treeDef.id,
        rotation: 0,
        isAreaInst: false,
        pxX,
        pxY,
        pxW,
        pxH,
        x: tx,
        y: ty,
        width: treeDef.width || 1,
        height: treeDef.height || 1,
        shapeCells: [{ x: 0, y: 0 }],
        rects: [{ x: pxX, y: pxY, w: pxW, h: pxH }],
        circle: { cx, cy, r },
        cells: [{ x: tx, y: ty }]
      });
      placedCount += 1;
    }
  }
}
