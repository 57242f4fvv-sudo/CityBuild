import { GameRegistry } from './core/registry.js';
import { GameMap } from './core/map.js';
import { WorldGen } from './core/worldgen.js';

// Базовый контент
import './content/needs.js';
import './content/world_presets/plains.js';
import './content/buildings/panel_house.js';

// Плагины
// import './plugins/airport.js';

const canvas = document.getElementById('gameCanvas');
const panel = document.getElementById('debugPanel');

const preset = GameRegistry.getWorldPreset('plains') || { width: 64, height: 64 };
const world = WorldGen.generate(preset);
const map = new GameMap(canvas, world.width, world.height);
map.setMapData(world.width, world.height, world.tiles);

let lastTapText = 'Тапни по клетке';

map.onTileTap = ({ tx, ty }) => {
  const tileType = world.tiles[ty * world.width + tx];
  lastTapText = `Клетка: (${tx}, ${ty}), тип: ${tileType}`;
  updateHud();
};

function updateHud() {
  if (!panel) return;
  panel.innerHTML = [
    '<b>Карта и генератор запущены</b>',
    `Seed: ${world.seed} | Размер: ${world.width}x${world.height}`,
    `Пресет карт: ${GameRegistry.getAllWorldPresets().length} | Зданий: ${GameRegistry.getAllBuildings().length}`,
    lastTapText
  ].join('<br>');
}

updateHud();

function loop() {
  map.render();
  requestAnimationFrame(loop);
}

loop();
