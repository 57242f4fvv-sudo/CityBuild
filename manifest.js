import { GameRegistry } from './core/registry.js';
import { GameMap } from './core/map.js';
import { WorldGen } from './core/worldgen.js';
import { SaveSystem } from './core/save.js';
import { GameUI } from './core/ui.js';

// Базовый контент
import './content/needs.js';
import './content/world_presets/plains.js';
import './content/buildings/panel_house.js';

// Плагины
// import './plugins/airport.js';

const canvas = document.getElementById('gameCanvas');
const panel = document.getElementById('debugPanel');

const preset = GameRegistry.getWorldPreset('plains') || { width: 64, height: 64 };
const saved = SaveSystem.loadLocal();

let world = saved
  ? { width: saved.width, height: saved.height, seed: saved.seed, tiles: saved.tiles }
  : WorldGen.generate(preset);

const map = new GameMap(canvas, world.width, world.height);
map.setMapData(world.width, world.height, world.tiles, saved?.buildings || []);

let statusText = saved ? 'Загружено автосохранение' : 'Тапни по клетке';

function updateHud() {
  if (!panel) return;
  panel.innerHTML = [
    `<b>Seed: ${world.seed}</b> | Зданий на карте: ${map.buildings.length}`,
    statusText
  ].join('<br>');
}

map.onTileTap = ({ tx, ty }) => {
  if (map.buildMode) {
    const placed = map.placeBuilding(map.buildMode.defId, tx, ty, map.buildMode.rotation);
    if (placed) {
      SaveSystem.saveLocal(world, map);
      statusText = `Построено в (${tx}, ${ty}) и сохранено`;
    } else {
      statusText = `Нельзя построить в (${tx}, ${ty})`;
    }
  } else if (map.bulldozeMode) {
    const removed = map.removeBuildingAt(tx, ty);
    if (removed) {
      SaveSystem.saveLocal(world, map);
      statusText = `Здание снесено (${tx}, ${ty})`;
    } else {
      statusText = `Нечего сносить в (${tx}, ${ty})`;
    }
  } else {
    const b = map.getBuildingAt(tx, ty);
    if (b) {
      const def = GameRegistry.getBuilding(b.defId);
      statusText = `Здание: ${def?.name || b.defId} (${b.x}, ${b.y})`;
    } else {
      const tileType = world.tiles[ty * world.width + tx];
      statusText = `Клетка: (${tx}, ${ty}), тип: ${tileType}`;
    }
  }
  updateHud();
};

new GameUI(map, {
  onStatus(msg) {
    statusText = msg;
    updateHud();
  },
  onSave() {
    const ok = SaveSystem.saveLocal(world, map);
    statusText = ok ? 'Сохранено в браузер' : 'Ошибка сохранения';
    updateHud();
  },
  onNewWorld() {
    world = WorldGen.generate({ ...preset, seed: undefined });
    map.setMapData(world.width, world.height, world.tiles, []);
    SaveSystem.saveLocal(world, map);
    statusText = `Создан новый мир (seed: ${world.seed})`;
    updateHud();
  }
});

updateHud();

function loop() {
  map.render();
  requestAnimationFrame(loop);
}

loop();
