function hash2D(x, y, seed) {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;

  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);

  const n00 = hash2D(xi, yi, seed);
  const n10 = hash2D(xi + 1, yi, seed);
  const n01 = hash2D(xi, yi + 1, seed);
  const n11 = hash2D(xi + 1, yi + 1, seed);

  const nx0 = n00 * (1 - u) + n10 * u;
  const nx1 = n01 * (1 - u) + n11 * u;
  return nx0 * (1 - v) + nx1 * v;
}

function fbm(x, y, seed, octaves = 4) {
  let value = 0;
  let amp = 0.5;
  let freq = 1;
  let maxAmp = 0;

  for (let i = 0; i < octaves; i++) {
    value += smoothNoise(x * freq, y * freq, seed + i * 101) * amp;
    maxAmp += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return value / maxAmp;
}

export const WorldGen = {
  generate(preset = {}) {
    const width = preset.width || 64;
    const height = preset.height || 64;
    const seed = preset.seed ?? Math.floor(Math.random() * 100000);
    const scale = preset.scale || 0.06;
    const waterLevel = preset.waterLevel ?? 0.36;

    const tiles = new Uint8Array(width * height);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const h = fbm(x * scale, y * scale, seed, 4);
        let tileType = 2; // трава

        if (h < waterLevel) {
          tileType = 0; // вода
        } else if (h < waterLevel + 0.06) {
          tileType = 1; // берег
        } else if (h > 0.72) {
          tileType = 3; // возвышенность
        }

        tiles[y * width + x] = tileType;
      }
    }

    return { width, height, seed, tiles };
  }
};
