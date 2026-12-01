export class GameMap {
  constructor(canvas, width = 64, height = 64) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = width;
    this.height = height;

    // 0 = вода, 1 = берег/песок, 2 = трава, 3 = возвышенность
    this.tiles = new Uint8Array(width * height);

    // Камера: позиция в мировых пикселях (при базовом tileSize = 32)
    this.baseTileSize = 32;
    this.camX = (width * this.baseTileSize) / 2;
    this.camY = (height * this.baseTileSize) / 2;
    this.zoom = 1;
    this.minZoom = 0.35;
    this.maxZoom = 3.0;

    // Выбранная клетка
    this.hoverTile = null;

    // Состояние тач/пойнтер-жестов
    this.pointers = new Map();
    this.lastPinchDist = null;
    this.lastPanPos = null;
    this.movedDuringGesture = false;

    this.resize();
    this.bindEvents();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.viewWidth = rect.width;
    this.viewHeight = rect.height;
  }

  setMapData(width, height, tiles) {
    this.width = width;
    this.height = height;
    this.tiles = tiles;
    this.camX = (width * this.baseTileSize) / 2;
    this.camY = (height * this.baseTileSize) / 2;
  }

  screenToWorld(sx, sy) {
    const wx = (sx - this.viewWidth / 2) / this.zoom + this.camX;
    const wy = (sy - this.viewHeight / 2) / this.zoom + this.camY;
    return { wx, wy };
  }

  screenToTile(sx, sy) {
    const { wx, wy } = this.screenToWorld(sx, sy);
    const tx = Math.floor(wx / this.baseTileSize);
    const ty = Math.floor(wy / this.baseTileSize);
    if (tx < 0 || ty < 0 || tx >= this.width || ty >= this.height) {
      return null;
    }
    return { tx, ty };
  }

  clampCamera() {
    const worldW = this.width * this.baseTileSize;
    const worldH = this.height * this.baseTileSize;
    const pad = 120;
    this.camX = Math.max(-pad, Math.min(worldW + pad, this.camX));
    this.camY = Math.max(-pad, Math.min(worldH + pad, this.camY));
  }

  bindEvents() {
    window.addEventListener('resize', () => this.resize());

    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.movedDuringGesture = false;

      if (this.pointers.size === 1) {
        this.lastPanPos = { x: e.clientX, y: e.clientY };
        this.lastPinchDist = null;
      } else if (this.pointers.size === 2) {
        const pts = Array.from(this.pointers.values());
        this.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        this.lastPanPos = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2
        };
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.pointers.has(e.pointerId)) {
        this.hoverTile = this.screenToTile(e.clientX, e.clientY);
        return;
      }

      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (this.pointers.size === 1 && this.lastPanPos) {
        const dx = e.clientX - this.lastPanPos.x;
        const dy = e.clientY - this.lastPanPos.y;
        if (Math.hypot(dx, dy) > 4) {
          this.movedDuringGesture = true;
        }
        this.camX -= dx / this.zoom;
        this.camY -= dy / this.zoom;
        this.lastPanPos = { x: e.clientX, y: e.clientY };
        this.clampCamera();
      } else if (this.pointers.size === 2) {
        this.movedDuringGesture = true;
        const pts = Array.from(this.pointers.values());
        const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
        const center = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2
        };

        if (this.lastPinchDist && dist > 0) {
          const factor = dist / this.lastPinchDist;
          this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * factor));
        }

        if (this.lastPanPos) {
          this.camX -= (center.x - this.lastPanPos.x) / this.zoom;
          this.camY -= (center.y - this.lastPanPos.y) / this.zoom;
          this.clampCamera();
        }

        this.lastPinchDist = dist;
        this.lastPanPos = center;
      }

      this.hoverTile = this.screenToTile(e.clientX, e.clientY);
    });

    const releasePointer = (e) => {
      const wasTap = !this.movedDuringGesture && this.pointers.size === 1;
      const tapPos = { x: e.clientX, y: e.clientY };

      this.pointers.delete(e.pointerId);

      if (wasTap && this.onTileTap) {
        const tile = this.screenToTile(tapPos.x, tapPos.y);
        if (tile) this.onTileTap(tile);
      }

      if (this.pointers.size === 1) {
        const onlyPt = Array.from(this.pointers.values())[0];
        this.lastPanPos = { x: onlyPt.x, y: onlyPt.y };
        this.lastPinchDist = null;
      } else if (this.pointers.size === 0) {
        this.lastPanPos = null;
        this.lastPinchDist = null;
      }
    };

    this.canvas.addEventListener('pointerup', releasePointer);
    this.canvas.addEventListener('pointercancel', releasePointer);

    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * factor));
    }, { passive: false });
  }

  getTileColor(type) {
    switch (type) {
      case 0: return '#1d4ed8'; // вода
      case 1: return '#d6b87c'; // песок/берег
      case 2: return '#3b7a3e'; // трава
      case 3: return '#5b6470'; // возвышенность
      default: return '#2c3540';
    }
  }

  render() {
    const ctx = this.ctx;
    ctx.fillStyle = '#0f1319';
    ctx.fillRect(0, 0, this.viewWidth, this.viewHeight);

    ctx.save();
    ctx.translate(this.viewWidth / 2, this.viewHeight / 2);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.camX, -this.camY);

    const ts = this.baseTileSize;

    // Видимые границы в клетках (чтобы не рисовать то, что за экраном)
    const topLeft = this.screenToWorld(0, 0);
    const botRight = this.screenToWorld(this.viewWidth, this.viewHeight);

    const startX = Math.max(0, Math.floor(topLeft.wx / ts));
    const endX = Math.min(this.width - 1, Math.ceil(botRight.wx / ts));
    const startY = Math.max(0, Math.floor(topLeft.wy / ts));
    const endY = Math.min(this.height - 1, Math.ceil(botRight.wy / ts));

    for (let y = startY; y <= endY; y++) {
      for (let x = startX; x <= endX; x++) {
        const type = this.tiles[y * this.width + x];
        ctx.fillStyle = this.getTileColor(type);
        ctx.fillRect(x * ts, y * ts, ts + 0.5, ts + 0.5);

        if (this.zoom >= 0.7) {
          ctx.strokeStyle = 'rgba(0, 0, 0, 0.14)';
          ctx.lineWidth = 1;
          ctx.strokeRect(x * ts + 0.5, y * ts + 0.5, ts - 1, ts - 1);
        }
      }
    }

    if (this.hoverTile) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2 / this.zoom;
      ctx.strokeRect(
        this.hoverTile.tx * ts + 1,
        this.hoverTile.ty * ts + 1,
        ts - 2,
        ts - 2
      );
    }

    ctx.restore();
  }
}
