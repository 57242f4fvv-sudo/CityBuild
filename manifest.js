import { GameRegistry, TILE_SIZE_PX } from './core/registry.js';
import { GameEngine } from './core/engine.js';
import { UtilitySystem } from './core/utilities.js';
import { EconomySystem } from './core/economy.js';
import { GameMap, PLOT_SIZE } from './core/map.js';
import { WORLD_SIZES, populateInitialTrees } from './core/worldgen.js';
import { registerInitialContent } from './content/buildings/panel_house.js';

const STARTER_CONTENT = {
  id: 'starter_pack',
  name: 'Базовый городской набор',
  resources: [
    { id: 'iron_ore', name: 'Железная руда', unit: 'т', basePrice: 12, depositType: 'iron', color: '#8b6f5c' },
    { id: 'iron_ingot', name: 'Железный слиток', unit: 'т', basePrice: 38, isRefined: true, color: '#b8c2cc' }
  ],
  buildings: [
    {
      id: 'tree',
      name: 'Дерево',
      category: 'nature',
      size: '1x1',
      cost: 25,
      upkeep: 0,
      isTree: true,
      color: '#22c55e'
    },
    {
      id: 'house',
      name: 'Частный дом',
      category: 'residential',
      size: '2x2',
      cost: 250,
      residents: 12,
      houseUpkeep: 4,
      residentUpkeep: 1.5,
      residentIncome: 6,
      color: '#5fa8d3',
      perResidentNeeds: { water: 120, electricity: 4, sewage: 100, internet: 15 }
    },
    {
      id: 'water_tower',
      name: 'Водонапорная башня',
      category: 'utilities',
      size: '2x2',
      cost: 600,
      upkeep: 15,
      color: '#3b82f6',
      supply: { water: 5000 },
      needs: { electricity: 40 }
    },
    {
      id: 'generator',
      name: 'Дизель-генератор',
      category: 'utilities',
      size: '2x2',
      cost: 800,
      upkeep: 25,
      color: '#f59e0b',
      supply: { electricity: 1200 }
    },
    {
      id: 'ambulance_station',
      name: 'Станция скорой помощи',
      category: 'services',
      size: '3x2',
      cost: 1800,
      upkeep: 45,
      color: '#ef4444',
      unlockPopulation: 5000,
      serviceType: 'ambulance',
      serviceCapacity: 150,
      radiusBase: 4,
      radiusFactor: 0.9,
      needs: { water: 400, electricity: 120, sewage: 300, internet: 40 }
    }
  ]
};

function bootstrap() {
  const debugPanel = document.getElementById('debugPanel');
  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas ? canvas.getContext('2d') : null;

  try {
    GameRegistry.registerPlugin(STARTER_CONTENT);
    registerInitialContent(GameRegistry);

    let selectedSize = WORLD_SIZES[1];
    let showSizeMenu = true;
    let panelCollapsed = false;
    let toolMode = { type: 'build', defId: 'tree' };
    let selectedLockedPlot = null;
    let statusMessage = '';

    let map = null;
    let engine = new GameEngine();
    engine.setSpeed(1);

    let utilities = null;
    let economy = null;

    function resizeCanvas() {
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.round(rect.width || window.innerWidth));
      canvas.height = Math.max(1, Math.round(rect.height || window.innerHeight));
    }

    function centerCameraOnStart(targetMap) {
      if (!canvas || !targetMap) return;
      const startPlot = targetMap.plots.find(p => p.unlocked) || targetMap.plots[0];
      if (!startPlot) return;
      const centerWorldX = (startPlot.x + startPlot.w * 0.5) * targetMap.tileSize;
      const centerWorldY = (startPlot.y + startPlot.h * 0.5) * targetMap.tileSize;
      targetMap.camera.x = centerWorldX - (canvas.width * 0.5) / targetMap.camera.zoom;
      targetMap.camera.y = centerWorldY - (canvas.height * 0.5) / targetMap.camera.zoom;
    }

    function initWorld(width, height) {
      const seed = Math.floor(Math.random() * 900000) + 1000;
      map = new GameMap(width, height, {
        tileSize: TILE_SIZE_PX,
        plotSizeX: PLOT_SIZE,
        plotSizeY: PLOT_SIZE,
        seed
      });
      populateInitialTrees(map, 'tree', seed + 77);

      engine.setSpeed(1);
      utilities = new UtilitySystem(map.width, map.height);
      economy = new EconomySystem(250000);

      selectedLockedPlot = null;
      statusMessage = `Мир ${width}×${height} · Попиксельная стройка + сетка клеток для дорог и подсчётов`;

      map.onSelectLockedPlot = (plot, price) => {
        selectedLockedPlot = plot;
        statusMessage = `Участок закрыт (${plot.w}×${plot.h}). Выкуп: $${price.toLocaleString('ru-RU')}`;
        renderHUD();
      };

      map.onPlaceBuilding = (def, placeX, placeY) => {
        if (economy.money < def.cost) {
          statusMessage = `Не хватает денег на «${def.name}» (нужно $${def.cost})`;
          renderHUD();
          return;
        }

        const placed = map.placeBuildingAtWorldPx(def, placeX, placeY);
        if (!placed.ok) {
          if (placed.lockedPlot) selectedLockedPlot = placed.lockedPlot;
          statusMessage = placed.reason;
          renderHUD();
          return;
        }

        economy.money -= def.cost;
        utilities.getOrCreateBuildingState?.(placed.building.uid, def);
        selectedLockedPlot = null;
        statusMessage = '';
        renderHUD();
      };

      map.onRemoveBuilding = clickedBuilding => {
        const def = GameRegistry.getBuilding(clickedBuilding.defId);
        const removed = map.removeBuilding(clickedBuilding.uid);
        if (removed) {
          utilities.buildingState?.delete?.(clickedBuilding.uid);
          statusMessage = `Убрано: ${def?.name || 'объект'}`;
          renderHUD();
        }
      };

      map.onStateChange = () => renderHUD();
      map.attachCanvasControls(canvas, () => toolMode);
      centerCameraOnStart(map);

      window.CityBuild = { registry: GameRegistry, engine, utilities, economy, map };
      renderHUD();
    }

    let hudScheduled = false;
    function scheduleHUD() {
      if (hudScheduled) return;
      hudScheduled = true;
      queueMicrotask(() => {
        hudScheduled = false;
        renderHUD();
      });
    }

    engine.on('onDay', () => {
      if (!map || !utilities || !economy) return;
      utilities.evaluateDay?.(map);
      economy.evaluateDay?.(map, utilities, map);
      scheduleHUD();
    });

    window.addEventListener('resize', resizeCanvas);
    resizeCanvas();
    initWorld(selectedSize.w, selectedSize.h);

    function getLivePopulation() {
      if (!map || !utilities) return 0;
      let pop = 0;
      for (const inst of map.buildings) {
        const def = GameRegistry.getBuilding(inst.defId);
        if (!def || def.isTree) continue;
        const st = utilities.getOrCreateBuildingState?.(inst.uid, def);
        if (st?.status !== 'closed') {
          pop += st?.currentResidents || 0;
        }
      }
      return pop;
    }

    let lastHudSignature = '';
    function renderHUD() {
      if (!debugPanel || !map || !economy || !engine || !utilities) return;

      const buildRow = debugPanel.querySelector('[data-build-scroll]');
      const prevScrollLeft = buildRow ? buildRow.scrollLeft : 0;

      if (showSizeMenu) {
        const sizeButtons = WORLD_SIZES
          .map(sz => {
            const active = sz.w === selectedSize.w && sz.h === selectedSize.h ? 'active-btn' : '';
            return `<button type="button" class="build-btn ${active}" data-size="${sz.w}x${sz.h}">${sz.label}</button>`;
          })
          .join('');

        debugPanel.innerHTML = `
          <div class="hud-top">
            <span><strong>Тестовый выбор размера мира</strong></span>
            <span>Участок: <strong>32×32</strong> · Первый выкуп: <strong>$200k</strong> (+$20k)</span>
          </div>
          <div class="hud-row">${sizeButtons}</div>
          <div class="hud-row">
            <button type="button" class="build-btn active-btn" data-start-world="1">Запустить мир ${selectedSize.label}</button>
          </div>
        `;
        return;
      }

      const residents = getLivePopulation();
      const dateStr = typeof engine.getDateLabel === 'function'
        ? engine.getDateLabel()
        : `День ${engine.day ?? 1}`;

      const delta = economy.lastDailyDelta || 0;
      const deltaSign = delta >= 0 ? '+' : '';
      const deltaColor = delta >= 0 ? '#4ade80' : '#f87171';

      const buildButtonsHtml = GameRegistry.getAllBuildings()
        .filter(b => b.id !== 'tree_oak')
        .map(b => {
          const active = toolMode.type === 'build' && toolMode.defId === b.id ? 'active-btn' : '';
          return `<button type="button" class="build-btn ${active}" data-def-id="${b.id}" style="flex:0 0 auto;">${b.name} ($${b.cost})</button>`;
        })
        .join('');

      const removeActive = toolMode.type === 'remove' ? 'active-btn' : '';
      const removeBtnHtml = `<button type="button" class="build-btn ${removeActive}" data-tool="remove" style="flex:0 0 auto;">Убрать</button>`;
      const rotateBtnHtml = `<button type="button" class="speed-btn" data-rotate-ghost="1">↻ ${(map.ghost.rotation || 0) * 90}°</button>`;
      const sizeMenuBtnHtml = `<button type="button" class="speed-btn" data-open-sizes="1">${map.width}×${map.height}</button>`;
      const collapseBtnHtml = `<button type="button" class="speed-btn" data-toggle-panel="1">${panelCollapsed ? '▼ Меню' : '▲ Скрыть'}</button>`;

      const speeds = [0, 1, 2, 3, 5];
      const speedHtml = speeds
        .map(sp => {
          const label = sp === 0 ? 'II' : `${sp}x`;
          const active = engine.speed === sp ? 'active-btn' : '';
          return `<button type="button" class="speed-btn ${active}" data-speed="${sp}">${label}</button>`;
        })
        .join('');

      const nextPlotPrice = map.getNextPlotPrice();
      const plotBtnHtml = selectedLockedPlot && !selectedLockedPlot.unlocked
        ? `<button type="button" class="build-btn active-btn" data-buy-plot="${selectedLockedPlot.id}">Купить участок #${selectedLockedPlot.id} за $${nextPlotPrice.toLocaleString('ru-RU')}</button>`
        : `<span class="hud-hint">Участок: $${nextPlotPrice.toLocaleString('ru-RU')}</span>`;

      const msgHtml = statusMessage
        ? `<div class="hud-hint" style="color:#fbbf24;">${statusMessage}</div>`
        : '';

      const sig = `${panelCollapsed ? 1 : 0}|${Math.floor(economy.money)}|${economy.lastDailyDelta || 0}|${dateStr}|${residents}|${utilities.cityHappiness ?? 100}|${engine.speed}|${toolMode.type}:${toolMode.defId || ''}|${map.ghost.rotation || 0}|${selectedLockedPlot?.id ?? ''}|${statusMessage}|${map.width}x${map.height}`;
      if (sig === lastHudSignature) return;
      lastHudSignature = sig;

      if (panelCollapsed) {
        debugPanel.innerHTML = `
          <div class="hud-top" style="margin-bottom:0;align-items:center;">
            <span><strong>$${Math.floor(economy.money).toLocaleString('ru-RU')}</strong> <small style="color:${deltaColor};">(${deltaSign}$${delta})</small></span>
            <span><strong>${dateStr}</strong></span>
            <span>Жит: <strong>${residents}</strong></span>
            ${collapseBtnHtml}
          </div>
          ${msgHtml}
        `;
        return;
      }

      debugPanel.innerHTML = `
        <div class="hud-top">
          <span><strong>$${Math.floor(economy.money).toLocaleString('ru-RU')}</strong> <small style="color:${deltaColor};">(${deltaSign}$${delta}/сут)</small></span>
          <span><strong>${dateStr}</strong></span>
          <span>Жит: <strong>${residents}</strong> · Рад: <strong>${utilities.cityHappiness ?? 100}%</strong></span>
          ${collapseBtnHtml}
        </div>
        <div class="hud-row">${speedHtml}${rotateBtnHtml}${sizeMenuBtnHtml}${removeBtnHtml}</div>
        <div class="hud-row" data-build-scroll="1" style="flex-wrap:nowrap;overflow-x:auto;-webkit-overflow-scrolling:touch;padding-bottom:2px;">${buildButtonsHtml}</div>
        <div class="hud-row" style="margin-bottom:0;align-items:center;">${plotBtnHtml}</div>
        ${msgHtml}
      `;

      const newBuildRow = debugPanel.querySelector('[data-build-scroll]');
      if (newBuildRow && prevScrollLeft > 0) {
        newBuildRow.scrollLeft = prevScrollLeft;
      }
    }

    if (debugPanel) {
      debugPanel.addEventListener('pointerdown', e => {
        e.stopPropagation();
      });

      debugPanel.addEventListener('click', e => {
        e.stopPropagation();

        const sizeBtn = e.target.closest('button[data-size]');
        if (sizeBtn) {
          const [w, h] = sizeBtn.dataset.size.split('x').map(Number);
          selectedSize = WORLD_SIZES.find(s => s.w === w && s.h === h) || { w, h, label: `${w}×${h}` };
          renderHUD();
          return;
        }

        if (e.target.closest('button[data-start-world]')) {
          showSizeMenu = false;
          lastHudSignature = '';
          initWorld(selectedSize.w, selectedSize.h);
          return;
        }

        if (e.target.closest('button[data-toggle-panel]')) {
          panelCollapsed = !panelCollapsed;
          renderHUD();
          return;
        }

        if (e.target.closest('button[data-rotate-ghost]')) {
          if (map) map.rotateGhost(1);
          renderHUD();
          return;
        }

        if (e.target.closest('button[data-open-sizes]')) {
          showSizeMenu = true;
          lastHudSignature = '';
          renderHUD();
          return;
        }

        if (e.target.closest('button[data-tool="remove"]')) {
          toolMode = { type: 'remove', defId: null };
          if (map) map.ghost.active = false;
          statusMessage = 'Режим «Убрать»: тапни по зданию или любому дереву';
          renderHUD();
          return;
        }

        const buyPlotBtn = e.target.closest('button[data-buy-plot]');
        if (buyPlotBtn && map && economy) {
          const plotId = Number(buyPlotBtn.dataset.buyPlot);
          const price = map.getNextPlotPrice();
          if (economy.money < price) {
            statusMessage = `Не хватает денег на выкуп участка (нужно $${price.toLocaleString('ru-RU')})`;
            renderHUD();
            return;
          }
          if (map.unlockPlot(plotId)) {
            economy.money -= price;
            selectedLockedPlot = null;
            statusMessage = `Участок #${plotId} (32×32) открыт за $${price.toLocaleString('ru-RU')}`;
            renderHUD();
          }
          return;
        }

        const buildBtn = e.target.closest('button[data-def-id]');
        if (buildBtn) {
          toolMode = { type: 'build', defId: buildBtn.dataset.defId };
          statusMessage = '';
          renderHUD();
          return;
        }

        const speedBtn = e.target.closest('button[data-speed]');
        if (speedBtn && engine) {
          engine.setSpeed(Number(speedBtn.dataset.speed));
          renderHUD();
        }
      });
    }

    GameRegistry.onChange(() => renderHUD());

    let lastTime = performance.now();
    function frame(now) {
      const dt = (now - lastTime) / 1000;
      lastTime = now;

      engine.update(dt);
      if (map && utilities) map.render(ctx, canvas, utilities);

      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
  } catch (err) {
    console.error(err);
    if (debugPanel) {
      debugPanel.textContent = `Ошибка запуска: ${err.message}`;
    }
  }
}

bootstrap();
