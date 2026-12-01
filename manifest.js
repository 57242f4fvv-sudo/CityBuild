import { GameEngine } from './core/engine.js';
import { UtilitySystem, NEED_UNITS, TILE_SIZE_PX } from './core/utilities.js';
import { EconomySystem } from './core/economy.js';
import { GameRegistry } from './core/registry.js';

export class GameApp {
  constructor({ map, world, saveSystem }) {
    this.map = map;
    this.world = world;
    this.saveSystem = saveSystem;

    this.engine = new GameEngine();
    this.utilities = new UtilitySystem(map.width, map.height);
    this.economy = new EconomySystem(50000);

    // Активный скрытый слой для просмотра/прокладки: null | 'water' | 'electricity' | 'sewage' | 'internet' | 'metro'
    this.activeOverlayLayer = null;
    this.selectedBuildingUid = null;

    // Суточный цикл симуляции
    this.engine.on('onDay', () => {
      this.utilities.evaluateDay(this.map);
      this.economy.evaluateDay(this.map, this.utilities, this.world);
      this.onHudUpdate?.(this.getHudSnapshot());
    });
  }

  setOverlayLayer(layerName) {
    this.activeOverlayLayer = layerName || null;
  }

  // Нажатие на клетку карты (в координатах сетки; 1 клетка = 8 px)
  handleCellTap(tileX, tileY) {
    if (this.activeOverlayLayer) {
      const current = this.utilities.hasNetworkCell(this.activeOverlayLayer, tileX, tileY);
      this.utilities.setNetworkCell(this.activeOverlayLayer, tileX, tileY, current ? 0 : 1);
      return { action: 'toggle_network', layer: this.activeOverlayLayer, x: tileX, y: tileY };
    }

    const building = this.map.getBuildingAt(tileX, tileY);
    if (!building) {
      this.selectedBuildingUid = null;
      return { action: 'deselect' };
    }

    this.selectedBuildingUid = building.uid;
    const stats = this.economy.getBuildingStats(building, this.utilities, { world: this.world });
    return { action: 'inspect', stats };
  }

  // Отрисовка оверлея скрытых слоёв и затемнения закрытых зданий
  renderOverlays(ctx, camera) {
    const colors = {
      water: 'rgba(0, 160, 255, 0.55)',
      electricity: 'rgba(255, 215, 0, 0.55)',
      sewage: 'rgba(139, 90, 43, 0.55)',
      internet: 'rgba(170, 80, 255, 0.55)',
      metro: 'rgba(255, 70, 70, 0.5)'
    };

    // 1. Затемнение закрытых зданий (30 дней без сетей)
    for (const b of this.map.buildings) {
      const st = this.utilities.getOrCreateBuildingState(b.uid);
      if (st.status !== 'closed') continue;
      ctx.fillStyle = 'rgba(15, 15, 20, 0.65)';
      const cells = b.cells?.length ? b.cells : [{ x: 0, y: 0 }];
      for (const c of cells) {
        ctx.fillRect(
          (b.x + c.x) * TILE_SIZE_PX - camera.x,
          (b.y + c.y) * TILE_SIZE_PX - camera.y,
          TILE_SIZE_PX,
          TILE_SIZE_PX
        );
      }
    }

    // 2. Скрытый слой сетей / метро (виден только при выборе слоя)
    if (this.activeOverlayLayer && this.utilities.layers[this.activeOverlayLayer]) {
      ctx.fillStyle = colors[this.activeOverlayLayer] || 'rgba(255,255,255,0.4)';
      const layer = this.utilities.layers[this.activeOverlayLayer];
      for (let y = 0; y < this.utilities.height; y++) {
        for (let x = 0; x < this.utilities.width; x++) {
          if (layer[y * this.utilities.width + x] === 1) {
            ctx.fillRect(
              x * TILE_SIZE_PX - camera.x,
              y * TILE_SIZE_PX - camera.y,
              TILE_SIZE_PX,
              TILE_SIZE_PX
            );
          }
        }
      }
    }
  }

  getHudSnapshot() {
    return {
      date: this.engine.getDateLabel(),
      speed: this.engine.speed,
      money: this.economy.money,
      dailyDelta: this.economy.lastDailyDelta,
      population: this.utilities.activePopulation,
      happiness: this.utilities.cityHappiness,
      warehouseUsed: this.economy.getWarehouseUsed(),
      warehouseCapacity: this.economy.getWarehouseCapacity(this.map, this.utilities),
      needUnits: NEED_UNITS
    };
  }
}
