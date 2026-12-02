import { GameRegistry, TILE_SIZE_PX } from './registry.js';

export function getTreeCircle(pxX, pxY, pxW, pxH) {
  const cx = pxX + pxW * 0.5;
  const cy = pxY + pxH * 0.5;
  const r = Math.max(1.5, Math.min(pxW, pxH) * 0.42);
  return { cx, cy, r };
}

export class GameRenderer {
  constructor(options = {}) {
    this.tileSize = options.tileSize || TILE_SIZE_PX;
  }

  drawBuildingRects(ctx, rects, fillStyle, strokeStyle, lineWidth = 0.8) {
    if (!ctx || !Array.isArray(rects) || rects.length === 0) return;

    ctx.fillStyle = fillStyle;
    for (const r of rects) {
      ctx.fillRect(r.pxX, r.pxY, r.pxW, r.pxH);
    }

    if (strokeStyle && lineWidth > 0) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      for (const r of rects) {
        ctx.strokeRect(r.pxX, r.pxY, r.pxW, r.pxH);
      }
    }
  }

  render(ctx, canvas, map, utilitySystem) {
    if (!ctx || !canvas || !map) return;

    const ts = map.tileSize || this.tileSize;
    const cam = map.camera;

    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#131923';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);

    const minX = Math.max(0, Math.floor(cam.x / ts) - 1);
    const maxX = Math.min(map.width, Math.ceil((cam.x + canvas.width / cam.zoom) / ts) + 1);
    const minY = Math.max(0, Math.floor(cam.y / ts) - 1);
    const maxY = Math.min(map.height, Math.ceil((cam.y + canvas.height / cam.zoom) / ts) + 1);

    // Базовый фон карты
    ctx.fillStyle = '#18202c';
    ctx.fillRect(minX * ts, minY * ts, (maxX - minX) * ts, (maxY - minY) * ts);

    // Месторождения ресурсов
    if (cam.zoom >= 0.85 && Array.isArray(map.deposits)) {
      const depositColorMap = new Map();
      for (const r of GameRegistry.getAllResources()) {
        if (r.depositType) depositColorMap.set(r.depositType, r.color || '#8b6f5c');
      }

      ctx.globalAlpha = 0.45;
      for (let y = minY; y < maxY; y++) {
        const rowOffset = y * map.width;
        for (let x = minX; x < maxX; x++) {
          const dep = map.deposits[rowOffset + x];
          if (!dep) continue;
          ctx.fillStyle = depositColorMap.get(dep) || '#8b6f5c';
          ctx.fillRect(x * ts + 1, y * ts + 1, ts - 2, ts - 2);
        }
      }
      ctx.globalAlpha = 1;
    }

    // Дороги
    if (map.roads) {
      ctx.fillStyle = '#475569';
      for (let y = minY; y < maxY; y++) {
        const rowOffset = y * map.width;
        for (let x = minX; x < maxX; x++) {
          if (map.roads[rowOffset + x] === 1) {
            ctx.fillRect(x * ts, y * ts, ts, ts);
          }
        }
      }
    }

    // Сетка тайлов при приближении
    if (cam.zoom >= 1.25) {
      ctx.strokeStyle = 'rgba(255,255,255,0.06)';
      ctx.lineWidth = 0.5;
      for (let x = minX; x <= maxX; x++) {
        ctx.beginPath();
        ctx.moveTo(x * ts, minY * ts);
        ctx.lineTo(x * ts, maxY * ts);
        ctx.stroke();
      }
      for (let y = minY; y <= maxY; y++) {
        ctx.beginPath();
        ctx.moveTo(minX * ts, y * ts);
        ctx.lineTo(maxX * ts, y * ts);
        ctx.stroke();
      }
    }

    // Постройки и деревья
    for (const inst of map.buildings || []) {
      const def = GameRegistry.getBuilding(inst.defId);
      if (!def) continue;

      const pxX = inst.pxX ?? inst.x * ts;
      const pxY = inst.pxY ?? inst.y * ts;
      const pxW = inst.pxW ?? def.width * ts;
      const pxH = inst.pxH ?? def.height * ts;

      if (
        pxX + pxW < minX * ts ||
        pxX > maxX * ts ||
        pxY + pxH < minY * ts ||
        pxY > maxY * ts
      ) {
        continue;
      }

      if (def.isTree) {
        const circle = inst.circle || getTreeCircle(pxX, pxY, pxW, pxH);
        ctx.fillStyle = def.color || '#22c55e';
        ctx.beginPath();
        ctx.arc(circle.cx, circle.cy, circle.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#14532d';
        ctx.lineWidth = 0.7;
        ctx.stroke();
        continue;
      }

      const rects = inst.rects || map.getShapeRects?.(inst, pxX, pxY) || [
        { pxX, pxY, pxW, pxH }
      ];
      const st = utilitySystem?.getOrCreateBuildingState?.(inst.uid, def);

      let strokeColor = '#ffffff';
      let lineWidth = 0.8;
      if (st?.status === 'half') {
        strokeColor = '#fbbf24';
        lineWidth = 1.5;
      } else if (st?.status === 'closed') {
        strokeColor = '#ef4444';
        lineWidth = 1.5;
      }

      this.drawBuildingRects(ctx, rects, def.color || '#7c8aa6', strokeColor, lineWidth);
    }

    // Призрак размещения (ghost)
    if (map.ghost?.active && map.ghost.defId) {
      const gDef = map.getOrientedDef?.(map.ghost.defId, map.ghost.rotation || 0)
        || GameRegistry.getBuilding(map.ghost.defId);
      if (gDef) {
        const check = map.canPlaceAtWorldPx?.(gDef, map.ghost.worldX, map.ghost.worldY, {
          rotation: gDef.rotation || 0
        }) || { ok: true };

        ctx.save();
        ctx.globalAlpha = 0.65;
        if (gDef.isTree) {
          const gCircle = check.circle || getTreeCircle(
            map.ghost.worldX,
            map.ghost.worldY,
            gDef.width * ts,
            gDef.height * ts
          );
          ctx.fillStyle = check.ok ? '#38bdf8' : '#ef4444';
          ctx.beginPath();
          ctx.arc(gCircle.cx, gCircle.cy, gCircle.r, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = check.ok ? '#e0f2fe' : '#fecaca';
          ctx.lineWidth = 1;
          ctx.stroke();
        } else {
          const ghostRects = map.getShapeRects?.(gDef, map.ghost.worldX, map.ghost.worldY) || [
            { pxX: map.ghost.worldX, pxY: map.ghost.worldY, pxW: gDef.width * ts, pxH: gDef.height * ts }
          ];
          this.drawBuildingRects(
            ctx,
            ghostRects,
            check.ok ? '#38bdf8' : '#ef4444',
            check.ok ? '#e0f2fe' : '#fecaca',
            1
          );
        }
        ctx.restore();
      }
    }

    // Выделение области при протягивании (dragArea)
    if (map.dragArea?.active) {
      const dDef = map.dragArea.defId ? GameRegistry.getBuilding(map.dragArea.defId) : null;
      const check = dDef && map.canPlaceAtWorldPx
        ? map.canPlaceAtWorldPx(dDef, map.dragArea.pxX, map.dragArea.pxY, {
            overridePxW: map.dragArea.pxW,
            overridePxH: map.dragArea.pxH
          })
        : { ok: true };

      ctx.save();
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = check.ok ? '#34d399' : '#ef4444';
      ctx.fillRect(map.dragArea.pxX, map.dragArea.pxY, map.dragArea.pxW, map.dragArea.pxH);
      ctx.globalAlpha = 0.95;
      ctx.strokeStyle = check.ok ? '#a7f3d0' : '#fecaca';
      ctx.lineWidth = 1.2;
      ctx.strokeRect(map.dragArea.pxX, map.dragArea.pxY, map.dragArea.pxW, map.dragArea.pxH);

      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 6px sans-serif';
      ctx.fillText(
        `${map.dragArea.widthCells}×${map.dragArea.heightCells}`,
        map.dragArea.pxX + 2,
        map.dragArea.pxY + 7
      );
      ctx.restore();
    }

    // Границы участков (plots)
    const nextPrice = typeof map.getNextPlotPrice === 'function' ? map.getNextPlotPrice() : 0;
    for (const plot of map.plots || []) {
      if (plot.x + plot.w < minX || plot.x > maxX || plot.y + plot.h < minY || plot.y > maxY) {
        continue;
      }

      if (!plot.unlocked) {
        ctx.fillStyle = 'rgba(7, 10, 16, 0.65)';
        ctx.fillRect(plot.x * ts, plot.y * ts, plot.w * ts, plot.h * ts);

        ctx.strokeStyle = 'rgba(248, 113, 113, 0.55)';
        ctx.lineWidth = 1;
        ctx.strokeRect(plot.x * ts, plot.y * ts, plot.w * ts, plot.h * ts);

        if (cam.zoom >= 0.85) {
          ctx.fillStyle = '#fca5a5';
          ctx.font = 'bold 6px sans-serif';
          ctx.fillText(`$${Math.round(nextPrice / 1000)}k`, plot.x * ts + 2, plot.y * ts + 7);
        }
      } else {
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(plot.x * ts, plot.y * ts, plot.w * ts, plot.h * ts);
      }
    }

    ctx.restore();
  }
}
