import { GameRegistry, TILE_SIZE_PX } from './core/registry.js';
import { GameMap } from './core/map.js';
import { GameRenderer } from './core/render.js';
import { NetworkLayer } from './core/network_layer.js';
import { UtilitySystem } from './core/utilities.js';
import { EconomySystem } from './core/economy.js';
import { WorldGenerator } from './core/worldgen.js';
import { SaveSystem } from './core/save.js';
import { SimulationEngine } from './core/engine.js';
import { UIController } from './core/ui.js';

import './content/needs.js';
import './content/buildings/panel_house.js';
import './content/world_presets/plains.js';

export const GAME_MANIFEST = {
  id: 'citybuild-modular',
  name: 'CityBuild',
  version: '0.2.0',
  tileSize: TILE_SIZE_PX,
  defaultPreset: 'plains',
  modules: {
    registry: GameRegistry,
    map: GameMap,
    renderer: GameRenderer,
    networkLayer: NetworkLayer,
    utilities: UtilitySystem,
    economy: EconomySystem,
    worldgen: WorldGenerator,
    save: SaveSystem,
    engine: SimulationEngine,
    ui: UIController
  }
};

export function createGameApp(options = {}) {
  const canvas =
    options.canvas ||
    document.getElementById('gameCanvas') ||
    document.querySelector('canvas');
  const ctx = canvas?.getContext('2d') || null;

  const presetId = options.presetId || GAME_MANIFEST.defaultPreset;
  const preset = GameRegistry.getWorldPreset?.(presetId) || null;

  const map = new GameMap({
    tileSize: GAME_MANIFEST.tileSize,
    width: options.width ?? preset?.width ?? 120,
    height: options.height ?? preset?.height ?? 120,
    seed: options.seed ?? preset?.seed ?? Date.now()
  });

  const renderer = new GameRenderer({
    tileSize: GAME_MANIFEST.tileSize
  });

  const networks = new NetworkLayer(map);
  const utilities = new UtilitySystem(map, networks);
  const economy = new EconomySystem(map, utilities);
  const worldgen = new WorldGenerator(map, utilities, economy);
  const save = new SaveSystem({ map, networks, utilities, economy });

  if (typeof worldgen.generate === 'function') {
    worldgen.generate(presetId, { seed: map.seed });
  }

  const centerTileX = Math.floor(map.width / 2);
  const centerTileY = Math.floor(map.height / 2);
  if (canvas) {
    map.centerOnTile(centerTileX, centerTileY, canvas);
  }

  const engine = new SimulationEngine({
    map,
    networks,
    utilities,
    economy
  });

  const ui = new UIController({
    canvas,
    map,
    renderer,
    networks,
    utilities,
    economy,
    save,
    engine
  });

  let rafId = null;
  let lastNow = performance.now();

  function renderFrame(now = performance.now()) {
    const dt = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
    lastNow = now;

    if (typeof engine.update === 'function') {
      engine.update(dt, now);
    }

    if (ctx && canvas) {
      renderer.render(ctx, canvas, map, utilities);
    }

    if (typeof ui.update === 'function') {
      ui.update(dt, now);
    }

    rafId = requestAnimationFrame(renderFrame);
  }

  function start() {
    if (rafId !== null) return;
    lastNow = performance.now();
    if (typeof ui.mount === 'function') {
      ui.mount();
    }
    if (typeof engine.start === 'function') {
      engine.start();
    }
    rafId = requestAnimationFrame(renderFrame);
  }

  function stop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (typeof engine.stop === 'function') {
      engine.stop();
    }
  }

  const app = {
    manifest: GAME_MANIFEST,
    canvas,
    ctx,
    map,
    renderer,
    networks,
    utilities,
    economy,
    worldgen,
    save,
    engine,
    ui,
    start,
    stop
  };

  if (options.autoStart !== false) {
    start();
  }

  window.CityBuildApp = app;
  return app;
}

if (typeof window !== 'undefined' && document.readyState !== 'loading') {
  createGameApp();
} else if (typeof window !== 'undefined') {
  window.addEventListener('DOMContentLoaded', () => createGameApp(), { once: true });
}
