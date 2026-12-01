import { GameRegistry, TILE_SIZE_PX } from './core/registry.js';
import { GameEngine } from './core/engine.js';

const STARTER_CONTENT = {
  id: 'starter_pack',
  name: 'Базовый городской набор',
  resources: [
    { id: 'iron_ore', name: 'Железная руда', unit: 'т', basePrice: 12, depositType: 'iron', color: '#8b6f5c' },
    { id: 'iron_ingot', name: 'Железный слиток', unit: 'т', basePrice: 38, isRefined: true, color: '#b8c2cc' }
  ],
  buildings: [
    {
      name: 'Частный дом',
      category: 'residential',
      size: '2x2',
      cost: 250,
      residents: 12,
      houseUpkeep: 4,
      residentUpkeep: 1.5,
      residentIncome: 6,
      color: '#5fa8d3',
      perResidentNeeds: { water: 12, electricity: 4, sewage: 10, internet: 2 }
    },
    {
      name: 'Водонапорная башня',
      category: 'utilities',
      size: '2x2',
      cost: 600,
      upkeep: 15,
      color: '#3b82f6',
      supply: { water: 2500 },
      needs: { electricity: 40 }
    },
    {
      name: 'Дизель-генератор',
      category: 'utilities',
      size: '2x2',
      cost: 800,
      upkeep: 25,
      color: '#f59e0b',
      supply: { electricity: 1200 }
    },
    {
      name: 'Сквер',
      category: 'parks',
      size: '2x2',
      cost: 300,
      upkeep: 8,
      color: '#22c55e',
      serviceType: 'parks',
      parkRadius: 5,
      needs: { water: 80, electricity: 10 }
    },
    {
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

function createBootWorld(width = 64, height = 64) {
  return {
    width,
    height,
    tileSize: TILE_SIZE_PX,
    buildings: [],
    nextUid: 1
  };
}

function bootstrap() {
  const debugPanel = document.getElementById('debugPanel');
  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas ? canvas.getContext('2d') : null;

  try {
    GameRegistry.registerPlugin(STARTER_CONTENT);

    const world = createBootWorld(64, 64);
    const engine = new GameEngine();
    engine.setSpeed(1);

    let selectedDefId = GameRegistry.getAllBuildings()[0]?.id || null;
    const camera = { x: 0, y: 0, zoom: 2 };

    function resizeCanvas() {
      if (!canvas) return;
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    }
    window.addEventListener('resize', resizeCanvas);
    resizeCanvas();

    function getTotalResidents() {
      let pop = 0;
      for (const inst of world.buildings) {
        const def = GameRegistry.getBuilding(inst.defId);
        if (def && def.residents) pop += def.residents;
      }
      return pop;
    }

    function renderHUD() {
      if (!debugPanel) return;
      const typesCount = GameRegistry.getAllBuildings().length;
      const resCount = GameRegistry.getAllResources().length;
      const builtCount = world.buildings.length;
      const residents = getTotalResidents();
      const dateStr = typeof engine.getDateLabel === 'function'
        ? engine.getDateLabel()
        : `День ${engine.day ?? 1}`;

      const buttonsHtml = GameRegistry.getAllBuildings()
        .map(b => {
          const active = b.id === selectedDefId ? 'active-btn' : '';
          return `<button type="button" class="build-btn ${active}" data-def-id="${b.id}">${b.name} ($${b.cost})</button>`;
        })
        .join('');

      const speeds = [0, 1, 2, 3, 5];
      const speedHtml = speeds
        .map(sp => {
          const label = sp === 0 ? 'II' : `${sp}x`;
          const active = engine.speed === sp ? 'active-btn' : '';
          return `<button type="button" class="speed-btn ${active}" data-speed="${sp}">${label}</button>`;
        })
        .join('');

      debugPanel.innerHTML = `
        <div class="hud-top">
          <span><strong>${dateStr}</strong></span>
          <span>Построено: <strong>${builtCount}</strong></span>
          <span>Жителей: <strong>${residents}</strong></span>
          <span>Типов: ${typesCount} / Рес: ${resCount}</span>
        </div>
        <div class="hud-row">${speedHtml}</div>
        <div class="hud-row">${buttonsHtml}</div>
        <div class="hud-hint">Тап по карте — поставить выбранное здание</div>
      `;
    }

    if (debugPanel) {
      debugPanel.addEventListener('pointerdown', e => {
        e.stopPropagation();
      });

      debugPanel.addEventListener('click', e => {
        e.stopPropagation();
        const buildBtn = e.target.closest('button[data-def-id]');
        if (buildBtn) {
          selectedDefId = buildBtn.dataset.defId;
          renderHUD();
          return;
        }
        const speedBtn = e.target.closest('button[data-speed]');
        if (speedBtn) {
          engine.setSpeed(Number(speedBtn.dataset.speed));
          renderHUD();
        }
      });
    }

    if (canvas) {
      canvas.addEventListener('click', e => {
        if (!selectedDefId) return;
        const def = GameRegistry.getBuilding(selectedDefId);
        if (!def) return;

        const rect = canvas.getBoundingClientRect();
        const scale = TILE_SIZE_PX * camera.zoom;
        const tileX = Math.floor((e.clientX - rect.left + camera.x) / scale);
        const tileY = Math.floor((e.clientY - rect.top + camera.y) / scale);

        if (tileX < 0 || tileY < 0 || tileX + def.width > world.width || tileY + def.height > world.height) {
          return;
        }

        world.buildings.push({
          uid: world.nextUid++,
          defId: def.id,
          x: tileX,
          y: tileY
        });
        renderHUD();
      });
    }

    engine.on('onDay', () => renderHUD());
    GameRegistry.onChange(() => renderHUD());
    renderHUD();

    let lastTime = performance.now();
    function frame(now) {
      const dt = (now - lastTime) / 1000;
      lastTime = now;

      engine.update(dt);

      if (ctx && canvas) {
        ctx.fillStyle = '#18202c';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        const scale = TILE_SIZE_PX * camera.zoom;
        ctx.strokeStyle = 'rgba(255,255,255,0.06)';
        ctx.lineWidth = 1;

        for (let x = 0; x <= world.width; x++) {
          ctx.beginPath();
          ctx.moveTo(x * scale, 0);
          ctx.lineTo(x * scale, world.height * scale);
          ctx.stroke();
        }
        for (let y = 0; y <= world.height; y++) {
          ctx.beginPath();
          ctx.moveTo(0, y * scale);
          ctx.lineTo(world.width * scale, y * scale);
          ctx.stroke();
        }

        for (const inst of world.buildings) {
          const def = GameRegistry.getBuilding(inst.defId);
          if (!def) continue;
          ctx.fillStyle = def.color || '#7c8aa6';
          ctx.fillRect(inst.x * scale, inst.y * scale, def.width * scale, def.height * scale);
          ctx.strokeStyle = '#ffffff';
          ctx.strokeRect(inst.x * scale, inst.y * scale, def.width * scale, def.height * scale);
        }
      }

      requestAnimationFrame(frame);
    }

    requestAnimationFrame(frame);
    window.CityBuild = { registry: GameRegistry, engine, world };
  } catch (err) {
    console.error(err);
    if (debugPanel) {
      debugPanel.textContent = `Ошибка запуска: ${err.message}`;
    }
  }
}

bootstrap();
