/**
 * Procedural texture atlas: paints every tile named in core/render/tiles.js
 * onto a 256x256 canvas (16x16 tiles of 16px), Minecraft-flavored but drawn
 * from scratch with a seeded RNG — the game ships zero image assets.
 */
import { TILE, ATLAS_TILES } from '../core/render/tiles.js';
import { makeRng } from '../core/math/rng.js';

const T = 16; // tile pixel size

/** per-pixel painter helper bound to one tile region */
class Px {
  constructor(data, ox, oy) {
    this.data = data;
    this.ox = ox;
    this.oy = oy;
  }

  set(x, y, r, g, b, a = 255) {
    if (x < 0 || x >= T || y < 0 || y >= T) return;
    const i = ((this.oy + y) * 256 + this.ox + x) * 4;
    this.data[i] = r; this.data[i + 1] = g; this.data[i + 2] = b; this.data[i + 3] = a;
  }

  fill(fn) {
    for (let y = 0; y < T; y++) {
      for (let x = 0; x < T; x++) {
        const c = fn(x, y);
        if (c) this.set(x, y, c[0], c[1], c[2], c[3] === undefined ? 255 : c[3]);
      }
    }
  }

  rect(x0, y0, w, h, r, g, b, a = 255) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) this.set(x, y, r, g, b, a);
    }
  }
}

const vary = (rng, base, amount) => Math.max(0, Math.min(255,
  Math.round(base + (rng.next() * 2 - 1) * amount)));

/** speckled solid color */
function noisy(px, rng, [r, g, b], amt = 12, alpha = 255) {
  px.fill(() => {
    const d = (rng.next() * 2 - 1) * amt;
    return [r + d, g + d, b + d, alpha];
  });
}

/** cobble-style cell pattern */
function cells(px, rng, base, line) {
  noisy(px, rng, base, 10);
  for (let i = 0; i < 14; i++) {
    const x = rng.nextInt(T), y = rng.nextInt(T);
    px.set(x, y, ...line);
    px.set(x + 1, y, ...line);
    px.set(x, y + 1, ...line);
  }
  // rough grid of darker seams
  for (let k = 0; k < 4; k++) {
    let x = rng.nextInt(T), y = rng.nextInt(T);
    for (let s = 0; s < 10; s++) {
      px.set(x, y, ...line);
      x += rng.range(-1, 1); y += rng.range(0, 1);
    }
  }
}

function ore(px, rng, spot) {
  noisy(px, rng, [127, 127, 127], 10);
  for (let i = 0; i < 5; i++) {
    const x = rng.range(1, 13), y = rng.range(1, 13);
    px.rect(x, y, 2, 2, ...spot);
    if (rng.next() < 0.6) px.set(x + rng.range(-1, 2), y + rng.range(-1, 2), ...spot);
  }
}

const painters = {
  stone: (px, rng) => noisy(px, rng, [127, 127, 127], 9),
  dirt: (px, rng) => noisy(px, rng, [134, 96, 67], 13),
  grass_top: (px, rng) => noisy(px, rng, [210, 210, 210], 25), // tinted green in-shader
  grass_side: (px, rng) => {
    noisy(px, rng, [134, 96, 67], 13);
    px.fill((x, y) => (y < 3 || (y === 3 && rng.next() < 0.5)
      ? [vary(rng, 110, 15), vary(rng, 170, 20), vary(rng, 75, 15)] : null));
  },
  cobblestone: (px, rng) => cells(px, rng, [122, 122, 122], [88, 88, 88]),
  planks: (px, rng) => {
    px.fill((x, y) => {
      const board = Math.floor(y / 4);
      const seam = y % 4 === 3;
      const base = seam ? 96 : 160 + (board % 2) * 8;
      const grain = (Math.sin(x * 1.7 + board * 5) * 8) | 0;
      return [base + grain - 28, base * 0.8 + grain - 30, base * 0.5 - 20];
    });
    px.set(3, 1, 90, 70, 40); px.set(12, 9, 90, 70, 40);
  },
  bedrock: (px, rng) => px.fill(() => {
    const v = rng.next() < 0.5 ? vary(rng, 40, 20) : vary(rng, 110, 25);
    return [v, v, v];
  }),
  sand: (px, rng) => noisy(px, rng, [219, 207, 163], 10),
  gravel: (px, rng) => {
    noisy(px, rng, [136, 126, 126], 14);
    for (let i = 0; i < 8; i++) {
      const x = rng.nextInt(15), y = rng.nextInt(15);
      const v = rng.next() < 0.5 ? 90 : 165;
      px.rect(x, y, 2, 2, v, v - 5, v - 8);
    }
  },
  log_side: (px, rng) => px.fill((x) => {
    const stripe = (Math.sin(x * 2.1) * 10) | 0;
    const v = 104 + stripe + rng.nextInt(8);
    return [v, v * 0.78, v * 0.45];
  }),
  log_top: (px, rng) => px.fill((x, y) => {
    const d = Math.max(Math.abs(x - 7.5), Math.abs(y - 7.5));
    const ring = (d | 0) % 2 === 0 ? 168 : 138;
    return d > 6.5 ? [104, 82, 47] : [ring, ring * 0.82, ring * 0.5];
  }),
  leaves: (px, rng) => px.fill(() => {
    if (rng.next() < 0.16) return [0, 0, 0, 0]; // cutout holes
    const v = vary(rng, 190, 45); // tinted green in-shader
    return [v, v, v];
  }),
  glass: (px, rng) => {
    px.fill(() => [255, 255, 255, 0]);
    for (let i = 0; i < T; i++) {
      px.set(i, 0, 210, 230, 235); px.set(i, 15, 210, 230, 235);
      px.set(0, i, 210, 230, 235); px.set(15, i, 210, 230, 235);
    }
    px.set(3, 2, 230, 245, 250); px.set(4, 3, 230, 245, 250);
    px.set(2, 3, 230, 245, 250); px.set(11, 11, 200, 225, 235);
    px.set(12, 12, 200, 225, 235);
  },
  sandstone_side: (px, rng) => {
    noisy(px, rng, [216, 203, 155], 8);
    px.fill((x, y) => (y === 0 || y === 15 ? [199, 186, 138] : null));
    for (let i = 0; i < 4; i++) {
      px.rect(rng.nextInt(12), rng.range(3, 11), rng.range(2, 5), 1, 196, 182, 133);
    }
  },
  sandstone_top: (px, rng) => noisy(px, rng, [222, 209, 160], 7),
  sandstone_bottom: (px, rng) => noisy(px, rng, [208, 194, 146], 7),
  water: (px, rng) => px.fill((x, y) => {
    const wave = Math.sin((x + y * 2.2) * 0.8) * 10;
    return [44 + wave, 92 + wave, 200 + wave, 200];
  }),
  bricks: (px, rng) => px.fill((x, y) => {
    const row = Math.floor(y / 4);
    const off = (row % 2) * 4;
    const seam = y % 4 === 3 || (x + off) % 8 === 7;
    return seam ? [148, 140, 136] : [vary(rng, 150, 10), 66, 58];
  }),
  bookshelf: (px, rng) => {
    painters.planks(px, rng);
    for (const y0 of [2, 9]) {
      px.rect(1, y0, 14, 5, 40, 30, 20);
      for (let x = 1; x < 15; x += rng.range(2, 3)) {
        const colors = [[170, 50, 50], [60, 90, 170], [70, 140, 70], [180, 160, 70]];
        const c = colors[rng.nextInt(4)];
        px.rect(x, y0, Math.min(2, 15 - x), 5, ...c);
        px.rect(x, y0 + 4, Math.min(2, 15 - x), 1, c[0] * 0.7, c[1] * 0.7, c[2] * 0.7);
      }
    }
  },
  mossy_cobblestone: (px, rng) => {
    cells(px, rng, [122, 122, 122], [88, 88, 88]);
    for (let i = 0; i < 10; i++) {
      const x = rng.nextInt(14), y = rng.nextInt(14);
      px.rect(x, y, rng.range(1, 3), rng.range(1, 2), 92, 128, 64);
    }
  },
  obsidian: (px, rng) => px.fill(() => {
    const v = rng.next() < 0.08 ? 70 : vary(rng, 22, 10);
    return [v * 0.9, v * 0.75, v * 1.35];
  }),
  glowstone: (px, rng) => px.fill(() => {
    const hot = rng.next() < 0.35;
    return hot ? [vary(rng, 250, 10), vary(rng, 215, 20), 120] : [176, 140, 88];
  }),
  coal_ore: (px, rng) => ore(px, rng, [35, 35, 35]),
  iron_ore: (px, rng) => ore(px, rng, [216, 175, 147]),
  gold_ore: (px, rng) => ore(px, rng, [252, 222, 112]),
  diamond_ore: (px, rng) => ore(px, rng, [102, 236, 226]),
  tall_grass: (px, rng) => {
    px.fill(() => [0, 0, 0, 0]);
    for (let b = 0; b < 7; b++) {
      const x0 = 1 + b * 2, h = rng.range(6, 13);
      let x = x0;
      for (let y = 15; y > 15 - h; y--) {
        const v = vary(rng, 200, 30); // tinted
        px.set(x, y, v, v, v);
        if (rng.next() < 0.3) x += rng.range(-1, 1);
      }
    }
  },
  poppy: (px, rng) => {
    px.fill(() => [0, 0, 0, 0]);
    for (let y = 6; y < 16; y++) px.set(7 + (y % 2 ? 0 : 1), y, 62, 120, 44);
    px.set(5, 8, 62, 120, 44); px.set(6, 7, 62, 120, 44);
    px.rect(6, 2, 4, 4, 218, 32, 32);
    px.rect(5, 3, 6, 2, 218, 32, 32);
    px.set(7, 3, 40, 30, 30); px.set(8, 4, 60, 30, 30);
  },
  dandelion: (px, rng) => {
    px.fill(() => [0, 0, 0, 0]);
    for (let y = 7; y < 16; y++) px.set(8, y, 62, 120, 44);
    px.rect(6, 3, 4, 4, 250, 216, 60);
    px.rect(7, 2, 2, 6, 250, 216, 60);
    px.set(7, 4, 255, 240, 140); px.set(8, 4, 255, 240, 140);
  },
  dead_bush: (px, rng) => {
    px.fill(() => [0, 0, 0, 0]);
    const branch = (x, y, dx, n) => {
      for (let i = 0; i < n; i++) {
        px.set(x, y, 123, 79, 25);
        x += dx + (rng.next() < 0.3 ? rng.range(-1, 1) : 0);
        y -= 1;
      }
    };
    branch(7, 15, 0, 8);
    branch(7, 11, -1, 5);
    branch(8, 12, 1, 6);
    branch(7, 9, -1, 4);
  },
  cactus_side: (px, rng) => px.fill((x, y) => {
    if (x === 0 || x === 15) return [10, 60, 20, 0]; // 1px inset transparent
    const rib = x % 4 === 2 ? -18 : 0;
    return [20, vary(rng, 116, 10) + rib, 26];
  }),
  cactus_top: (px, rng) => px.fill((x, y) => {
    if (x === 0 || x === 15 || y === 0 || y === 15) return [0, 0, 0, 0];
    return [96, vary(rng, 140, 8), 40];
  }),
  sugar_cane: (px, rng) => {
    px.fill(() => [0, 0, 0, 0]);
    for (const x of [3, 7, 11]) {
      for (let y = 0; y < 16; y++) {
        const joint = y % 5 === 4;
        px.set(x, y, joint ? 150 : 130, joint ? 190 : 200, joint ? 90 : 110);
        px.set(x + 1, y, joint ? 140 : 110, joint ? 180 : 180, joint ? 80 : 90);
      }
    }
  },
  torch: (px, rng) => {
    px.fill(() => [0, 0, 0, 0]);
    px.rect(7, 6, 2, 10, 140, 108, 66);   // stick
    px.rect(7, 8, 2, 1, 120, 92, 56);
    px.rect(7, 6, 2, 2, 255, 216, 64);    // flame head
    px.set(7, 5, 255, 160, 32); px.set(8, 5, 255, 160, 32);
  },
  rs_torch_on: (px, rng) => {
    px.fill(() => [0, 0, 0, 0]);
    px.rect(7, 6, 2, 10, 140, 108, 66);
    px.rect(7, 5, 2, 3, 255, 60, 40);
    px.set(7, 4, 255, 120, 100); px.set(8, 4, 255, 120, 100);
  },
  rs_torch_off: (px, rng) => {
    px.fill(() => [0, 0, 0, 0]);
    px.rect(7, 6, 2, 10, 140, 108, 66);
    px.rect(7, 5, 2, 3, 90, 20, 16);
  },
  dust_line: (px, rng) => {
    // vertical white line (tinted red by power); mesher rotates uvs
    px.fill(() => [0, 0, 0, 0]);
    for (let y = 0; y < 16; y++) {
      px.set(6, y, 230, 230, 230, 120);
      px.set(7, y, 255, 255, 255);
      px.set(8, y, 255, 255, 255);
      px.set(9, y, 230, 230, 230, 120);
    }
  },
  dust_dot: (px, rng) => {
    px.fill(() => [0, 0, 0, 0]);
    px.rect(5, 5, 6, 6, 255, 255, 255);
    px.rect(6, 6, 4, 4, 255, 255, 255);
    px.set(5, 5, 230, 230, 230, 140); px.set(10, 5, 230, 230, 230, 140);
    px.set(5, 10, 230, 230, 230, 140); px.set(10, 10, 230, 230, 230, 140);
  },
  repeater_off: (px, rng) => diodeTop(px, rng, [90, 90, 90]),
  repeater_on: (px, rng) => diodeTop(px, rng, [200, 60, 50]),
  comparator_off: (px, rng) => diodeTop(px, rng, [90, 90, 90], true),
  comparator_on: (px, rng) => diodeTop(px, rng, [200, 60, 50], true),
  smooth_stone: (px, rng) => noisy(px, rng, [158, 158, 158], 4),
  piston_side: (px, rng) => {
    px.fill((x, y) => {
      if (y < 4) return [vary(rng, 156, 12), 128, 78]; // wooden head band
      return [vary(rng, 110, 8), 110, 110];
    });
    px.rect(0, 4, 16, 1, 80, 80, 80);
  },
  piston_face: (px, rng) => px.fill((x, y) => {
    const border = x === 0 || y === 0 || x === 15 || y === 15;
    return border ? [128, 104, 62] : [vary(rng, 156, 10), 128, 78];
  }),
  piston_back: (px, rng) => {
    noisy(px, rng, [110, 110, 110], 6);
    px.rect(4, 4, 8, 8, 90, 90, 90);
  },
  piston_inner: (px, rng) => noisy(px, rng, [126, 126, 126], 5),
  piston_face_sticky: (px, rng) => px.fill((x, y) => {
    const border = x === 0 || y === 0 || x === 15 || y === 15;
    return border ? [128, 104, 62] : [vary(rng, 120, 12), vary(rng, 180, 10), 100];
  }),
  redstone_block: (px, rng) => px.fill((x, y) => {
    const edge = x % 8 === 0 || y % 8 === 0;
    return edge ? [140, 20, 16] : [vary(rng, 200, 18), 30, 24];
  }),
  lamp_off: (px, rng) => lampTile(px, rng, [86, 60, 34], [140, 100, 60]),
  lamp_on: (px, rng) => lampTile(px, rng, [200, 150, 70], [255, 220, 120]),
  chest_front: (px, rng) => {
    chestSide(px, rng);
    px.rect(7, 6, 2, 4, 60, 60, 60);
    px.rect(7, 6, 2, 2, 160, 160, 160); // latch
  },
  chest_side: (px, rng) => chestSide(px, rng),
  chest_top: (px, rng) => {
    noisy(px, rng, [148, 106, 56], 10);
    for (let i = 0; i < 16; i++) {
      px.set(i, 0, 96, 68, 36); px.set(i, 15, 96, 68, 36);
      px.set(0, i, 96, 68, 36); px.set(15, i, 96, 68, 36);
    }
  },
  door_upper: (px, rng) => {
    doorBase(px, rng);
    px.rect(2, 2, 5, 4, 40, 60, 80);   // windows
    px.rect(9, 2, 5, 4, 40, 60, 80);
    px.rect(3, 3, 2, 2, 120, 170, 200);
    px.rect(10, 3, 2, 2, 120, 170, 200);
  },
  door_lower: (px, rng) => doorBase(px, rng),
  trapdoor: (px, rng) => {
    painters.planks(px, rng);
    for (let i = 0; i < 16; i++) {
      px.set(i, 0, 96, 78, 40); px.set(i, 15, 96, 78, 40);
      px.set(0, i, 96, 78, 40); px.set(15, i, 96, 78, 40);
    }
    px.rect(6, 6, 4, 4, 100, 80, 45);
  },
  stone_slab_side: (px, rng) => {
    noisy(px, rng, [140, 140, 140], 6);
    px.rect(0, 0, 16, 1, 172, 172, 172);
    px.rect(0, 15, 16, 1, 110, 110, 110);
  },
  stone_slab_top: (px, rng) => noisy(px, rng, [168, 168, 168], 4)
};

function diodeTop(px, rng, accent, comparator = false) {
  noisy(px, rng, [158, 158, 158], 4);
  // arrow pointing "north" (up in tile space = -z canonical)
  const [r, g, b] = accent;
  for (let i = 0; i < 4; i++) {
    // triangle rows widening downward from the tip at (7..8, 3)
    px.rect(7 - i, 3 + i, 2 + i * 2, 1, r, g, b);
  }
  px.rect(7, 7, 2, 5, r * 0.8, g * 0.8, b * 0.8); // shaft
  if (comparator) px.rect(6, 13, 4, 2, r, g, b);
}

function lampTile(px, rng, dark, bright) {
  px.fill((x, y) => {
    const border = x === 0 || y === 0 || x === 15 || y === 15;
    const cross = (x > 3 && x < 12 && y > 3 && y < 12);
    if (border) return [dark[0] * 0.8, dark[1] * 0.8, dark[2] * 0.8];
    return cross ? [vary(rng, bright[0], 10), bright[1], bright[2]] : dark;
  });
}

function chestSide(px, rng) {
  noisy(px, rng, [148, 106, 56], 10);
  for (let i = 0; i < 16; i++) {
    px.set(i, 0, 96, 68, 36); px.set(i, 15, 96, 68, 36);
    px.set(0, i, 96, 68, 36); px.set(15, i, 96, 68, 36);
  }
  px.rect(0, 9, 16, 1, 90, 64, 34);
}

function doorBase(px, rng) {
  px.fill((x, y) => {
    const frame = x < 2 || x > 13 || y < 2 || y > 13 || (x > 6 && x < 9);
    const v = frame ? 132 : 150;
    return [v + rng.nextInt(8), v * 0.76, v * 0.45];
  });
}

/**
 * Build the atlas canvas. Returns {canvas, draw(tile, ctx2d, x, y, size)}.
 */
export function buildAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(256, 256);

  for (const [name, tile] of Object.entries(TILE)) {
    const painter = painters[name];
    const ox = (tile % ATLAS_TILES) * T;
    const oy = Math.floor(tile / ATLAS_TILES) * T;
    const px = new Px(img.data, ox, oy);
    if (painter) {
      painter(px, makeRng(0xc0ffee ^ (tile * 7919)));
    } else {
      // magenta checkerboard for anything missed
      px.fill((x, y) => ((x + y) % 2 ? [255, 0, 255] : [0, 0, 0]));
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas;
}
