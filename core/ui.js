import { GameRegistry } from './registry.js';

export class GameUI {
  constructor(map, actions) {
    this.map = map;
    this.actions = actions;
    this.buildBottomBar();
  }

  buildBottomBar() {
    const bar = document.createElement('div');
    bar.id = 'bottomBar';

    const buildings = GameRegistry.getAllBuildings();
    for (const b of buildings) {
      const btn = document.createElement('button');
      btn.className = 'ui-btn';
      btn.textContent = `🏗 ${b.name}`;
      btn.onclick = () => {
        const active = this.map.buildMode?.defId === b.id;
        this.map.bulldozeMode = false;
        this.map.buildMode = active ? null : { defId: b.id, rotation: 0 };
        this.syncButtons();
      };
      btn.dataset.mode = `build:${b.id}`;
      bar.appendChild(btn);
    }

    const rotateBtn = document.createElement('button');
    rotateBtn.className = 'ui-btn';
    rotateBtn.textContent = '↻ Поворот';
    rotateBtn.onclick = () => {
      if (this.map.buildMode) {
        this.map.buildMode.rotation = (this.map.buildMode.rotation + 1) % 4;
        this.actions.onStatus('Поворот: ' + (this.map.buildMode.rotation * 90) + '°');
      }
    };
    bar.appendChild(rotateBtn);

    const bulldozeBtn = document.createElement('button');
    bulldozeBtn.className = 'ui-btn';
    bulldozeBtn.textContent = '🚜 Снос';
    bulldozeBtn.dataset.mode = 'bulldoze';
    bulldozeBtn.onclick = () => {
      this.map.buildMode = null;
      this.map.bulldozeMode = !this.map.bulldozeMode;
      this.syncButtons();
    };
    bar.appendChild(bulldozeBtn);

    const saveBtn = document.createElement('button');
    saveBtn.className = 'ui-btn';
    saveBtn.textContent = '💾 Сейв';
    saveBtn.onclick = () => this.actions.onSave();
    bar.appendChild(saveBtn);

    const newBtn = document.createElement('button');
    newBtn.className = 'ui-btn';
    newBtn.textContent = '🌍 Новый мир';
    newBtn.onclick = () => this.actions.onNewWorld();
    bar.appendChild(newBtn);

    document.body.appendChild(bar);
    this.bar = bar;
  }

  syncButtons() {
    if (!this.bar) return;
    const buttons = this.bar.querySelectorAll('.ui-btn');
    buttons.forEach(btn => {
      const mode = btn.dataset.mode;
      let isActive = false;
      if (mode === 'bulldoze' && this.map.bulldozeMode) isActive = true;
      if (mode && mode.startsWith('build:') && this.map.buildMode?.defId === mode.slice(6)) {
        isActive = true;
      }
      btn.classList.toggle('active', isActive);
    });
  }
}
