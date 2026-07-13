/**
 * HUD & UI: hotbar with rendered item icons, inventory picker, chest UI
 * (feeds comparators!), chat/command console, debug overlay, water tint.
 */
import { BLOCK, blockDefs } from '../core/blocks/blocks.js';
import { TILE, blockFaceTile, tileUV, ATLAS_TILES } from '../core/render/tiles.js';
import { DIR_UP, DIR_NORTH, DIR_EAST } from '../core/constants.js';
import { executeCommand } from '../core/commands/commands.js';
import { BIOME_NAMES } from '../core/world/worldgen.js';
import { MAX_STACK } from '../core/inventory/inventory.js';

/** items offered in the creative inventory (id -> label) */
const FLAT_ITEMS = new Set([
  BLOCK.TORCH, BLOCK.REDSTONE_TORCH, BLOCK.REDSTONE_DUST, BLOCK.REPEATER,
  BLOCK.COMPARATOR, BLOCK.LEVER, BLOCK.BUTTON, BLOCK.PRESSURE_PLATE,
  BLOCK.TALL_GRASS, BLOCK.POPPY, BLOCK.DANDELION, BLOCK.DEAD_BUSH,
  BLOCK.SUGAR_CANE, BLOCK.DOOR, BLOCK.WATER
]);
const FLAT_TILE = {
  [BLOCK.TORCH]: TILE.torch,
  [BLOCK.REDSTONE_TORCH]: TILE.rs_torch_on,
  [BLOCK.REDSTONE_DUST]: TILE.dust_dot,
  [BLOCK.REPEATER]: TILE.repeater_off,
  [BLOCK.COMPARATOR]: TILE.comparator_off,
  [BLOCK.LEVER]: TILE.torch,
  [BLOCK.BUTTON]: TILE.stone,
  [BLOCK.PRESSURE_PLATE]: TILE.stone_slab_top,
  [BLOCK.TALL_GRASS]: TILE.tall_grass,
  [BLOCK.POPPY]: TILE.poppy,
  [BLOCK.DANDELION]: TILE.dandelion,
  [BLOCK.DEAD_BUSH]: TILE.dead_bush,
  [BLOCK.SUGAR_CANE]: TILE.sugar_cane,
  [BLOCK.DOOR]: TILE.door_lower,
  [BLOCK.WATER]: TILE.water
};

export const CREATIVE_ITEMS = [
  BLOCK.GRASS, BLOCK.DIRT, BLOCK.STONE, BLOCK.COBBLESTONE, BLOCK.PLANKS,
  BLOCK.LOG, BLOCK.LEAVES, BLOCK.SAND, BLOCK.SANDSTONE, BLOCK.GRAVEL,
  BLOCK.GLASS, BLOCK.BRICKS, BLOCK.BOOKSHELF, BLOCK.MOSSY_COBBLESTONE,
  BLOCK.OBSIDIAN, BLOCK.GLOWSTONE, BLOCK.BEDROCK,
  BLOCK.COAL_ORE, BLOCK.IRON_ORE, BLOCK.GOLD_ORE, BLOCK.DIAMOND_ORE,
  BLOCK.SLAB, BLOCK.STAIRS, BLOCK.FENCE, BLOCK.DOOR, BLOCK.TRAPDOOR,
  BLOCK.CHEST, BLOCK.TORCH, BLOCK.WATER,
  BLOCK.REDSTONE_DUST, BLOCK.REDSTONE_TORCH, BLOCK.REPEATER, BLOCK.COMPARATOR,
  BLOCK.LEVER, BLOCK.BUTTON, BLOCK.PRESSURE_PLATE, BLOCK.REDSTONE_BLOCK,
  BLOCK.REDSTONE_LAMP, BLOCK.PISTON, BLOCK.STICKY_PISTON,
  BLOCK.TALL_GRASS, BLOCK.POPPY, BLOCK.DANDELION, BLOCK.CACTUS, BLOCK.SUGAR_CANE
];

export class Hud {
  constructor(world, atlasCanvas, player) {
    this.world = world;
    this.atlas = atlasCanvas;
    this.player = player;
    this.hotbar = [
      BLOCK.GRASS, BLOCK.STONE, BLOCK.PLANKS, BLOCK.GLASS, BLOCK.TORCH,
      BLOCK.REDSTONE_DUST, BLOCK.REDSTONE_TORCH, BLOCK.REPEATER, BLOCK.LEVER
    ];
    this.selected = 0;
    this.openChestPos = null;
    this.iconCache = new Map();
    this.fps = 0;
    this.frameCount = 0;
    this.frameTimer = 0;

    this.el = {
      hotbar: document.getElementById('hotbar'),
      itemname: document.getElementById('itemname'),
      debug: document.getElementById('debug'),
      chatlog: document.getElementById('chatlog'),
      chatinput: document.getElementById('chatinput'),
      inventory: document.getElementById('inventory'),
      invgrid: document.getElementById('invgrid'),
      chestui: document.getElementById('chestui'),
      chestgrid: document.getElementById('chestgrid'),
      chestsignal: document.getElementById('chestsignal'),
      watertint: document.getElementById('watertint'),
      crosshair: document.getElementById('crosshair')
    };
    this.buildHotbar();
    this.buildInventory();
    this.bindKeys();
    player.selectedItem = this.hotbar[0];
    player.onPickBlock = (id) => this.setHotbarItem(this.selected, id);
    player.onOpenChest = (x, y, z) => this.openChest(x, y, z);
  }

  // ---------- icons ----------
  icon(id, size = 36) {
    const key = id + ':' + size;
    if (this.iconCache.has(key)) return this.iconCache.get(key).cloneNode ?
      this.copyIcon(this.iconCache.get(key)) : null;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = false;
    const drawTile = (tile, dx, dy, dw, dh) => {
      const sx = (tile % ATLAS_TILES) * 16;
      const sy = Math.floor(tile / ATLAS_TILES) * 16;
      ctx.drawImage(this.atlas, sx, sy, 16, 16, dx, dy, dw, dh);
    };
    if (FLAT_ITEMS.has(id)) {
      drawTile(FLAT_TILE[id] ?? TILE.stone, 2, 2, size - 4, size - 4);
      if (id === BLOCK.REDSTONE_DUST) { // tint the white dust red
        ctx.globalCompositeOperation = 'source-atop';
        ctx.fillStyle = 'rgba(200,30,30,0.85)';
        ctx.fillRect(0, 0, size, size);
        ctx.globalCompositeOperation = 'source-over';
      }
    } else {
      // pseudo-isometric cube: top + front + side
      const top = blockFaceTile(id, 0, DIR_UP);
      const front = blockFaceTile(id, 0, DIR_NORTH);
      const side = blockFaceTile(id, 0, DIR_EAST);
      const s = size;
      ctx.save();
      // top (parallelogram)
      ctx.setTransform(0.5, -0.25, 0.5, 0.25, s * 0.0, s * 0.28);
      drawTile(top, 0, 0, s, s);
      // front-left
      ctx.setTransform(0.5, 0.25, 0, 0.55, 0, s * 0.28);
      ctx.filter = 'brightness(0.8)';
      drawTile(front, 0, 0, s, s);
      // right
      ctx.setTransform(0.5, -0.25, 0, 0.55, s * 0.5, s * 0.53);
      ctx.filter = 'brightness(0.6)';
      drawTile(side, 0, 0, s, s);
      ctx.restore();
      ctx.filter = 'none';
      // green tint for grass-top style icons
      if (id === BLOCK.GRASS || id === BLOCK.LEAVES) {
        ctx.globalCompositeOperation = 'multiply';
        ctx.setTransform(0.5, -0.25, 0.5, 0.25, 0, s * 0.28);
        ctx.fillStyle = id === BLOCK.GRASS ? 'rgba(120,200,90,1)' : 'rgba(100,190,80,1)';
        if (id === BLOCK.LEAVES) ctx.setTransform(1, 0, 0, 1, 0, 0), ctx.fillRect(0, 0, s, s);
        else ctx.fillRect(0, 0, s, s);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalCompositeOperation = 'source-over';
      }
    }
    this.iconCache.set(key, c);
    return this.copyIcon(c);
  }

  copyIcon(src) {
    const c = document.createElement('canvas');
    c.width = src.width; c.height = src.height;
    c.getContext('2d').drawImage(src, 0, 0);
    return c;
  }

  // ---------- hotbar ----------
  buildHotbar() {
    this.el.hotbar.innerHTML = '';
    this.slots = [];
    for (let i = 0; i < 9; i++) {
      const slot = document.createElement('div');
      slot.className = 'slot' + (i === this.selected ? ' selected' : '');
      const label = document.createElement('div');
      label.className = 'label';
      label.textContent = String(i + 1);
      slot.appendChild(this.icon(this.hotbar[i]));
      slot.appendChild(label);
      this.el.hotbar.appendChild(slot);
      this.slots.push(slot);
    }
  }

  select(i) {
    this.selected = ((i % 9) + 9) % 9;
    this.slots.forEach((s, k) => s.classList.toggle('selected', k === this.selected));
    this.player.selectedItem = this.hotbar[this.selected];
    this.flashItemName(this.hotbar[this.selected]);
  }

  setHotbarItem(i, id) {
    this.hotbar[i] = id;
    const slot = this.slots[i];
    slot.replaceChild(this.icon(id), slot.firstChild);
    if (i === this.selected) this.player.selectedItem = id;
    this.flashItemName(id);
  }

  flashItemName(id) {
    this.el.itemname.textContent = blockDefs[id].name;
    this.el.itemname.style.opacity = 1;
    clearTimeout(this._nameTimer);
    this._nameTimer = setTimeout(() => (this.el.itemname.style.opacity = 0), 1200);
  }

  // ---------- inventory modal ----------
  buildInventory() {
    this.el.invgrid.innerHTML = '';
    for (const id of CREATIVE_ITEMS) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.title = blockDefs[id].name;
      cell.appendChild(this.icon(id, 34));
      cell.addEventListener('click', () => {
        this.setHotbarItem(this.selected, id);
      });
      this.el.invgrid.appendChild(cell);
    }
  }

  toggleInventory(force) {
    const show = force !== undefined ? force :
      this.el.inventory.style.display !== 'block';
    this.el.inventory.style.display = show ? 'block' : 'none';
    this.player.paused = show || this.el.chestui.style.display === 'block';
    if (show) document.exitPointerLock();
    return show;
  }

  // ---------- chest UI ----------
  openChest(x, y, z) {
    this.openChestPos = [x, y, z];
    this.renderChest();
    this.el.chestui.style.display = 'block';
    this.player.paused = true;
    document.exitPointerLock();
  }

  closeChest() {
    this.el.chestui.style.display = 'none';
    this.openChestPos = null;
    this.player.paused = false;
  }

  renderChest() {
    if (!this.openChestPos) return;
    const [x, y, z] = this.openChestPos;
    const ent = this.world.getBlockEntity(x, y, z);
    if (!ent) return this.closeChest();
    const inv = ent.inv;
    this.el.chestsignal.textContent = ` — comparator signal: ${inv.comparatorSignal()}`;
    this.el.chestgrid.innerHTML = '';
    for (let i = 0; i < inv.size; i++) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      const s = inv.getSlot(i);
      if (s) {
        cell.appendChild(this.icon(s.id, 30));
        const count = document.createElement('div');
        count.className = 'count';
        count.textContent = s.count;
        cell.appendChild(count);
        cell.title = blockDefs[s.id].name;
      }
      cell.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const cur = inv.getSlot(i);
        if (e.button === 2) {
          // right: put one / take half
          if (cur && cur.id === this.player.selectedItem && cur.count < MAX_STACK) {
            inv.setSlot(i, cur.id, cur.count + 1);
          } else if (!cur) {
            inv.setSlot(i, this.player.selectedItem, 1);
          } else {
            inv.setSlot(i, cur.id, Math.floor(cur.count / 2));
          }
        } else {
          // left: put a full stack / take the stack
          if (!cur) inv.setSlot(i, this.player.selectedItem, MAX_STACK);
          else inv.clearSlot(i);
        }
        this.renderChest();
      });
      cell.addEventListener('contextmenu', (e) => e.preventDefault());
      this.el.chestgrid.appendChild(cell);
    }
  }

  // ---------- chat ----------
  openChat(prefill = '') {
    this.el.chatinput.style.display = 'block';
    this.el.chatinput.value = prefill;
    this.el.chatinput.focus();
    this.player.paused = true;
  }

  closeChat() {
    this.el.chatinput.style.display = 'none';
    this.el.chatinput.blur();
    this.player.paused = false;
  }

  log(message) {
    const div = document.createElement('div');
    div.textContent = message;
    this.el.chatlog.appendChild(div);
    while (this.el.chatlog.children.length > 8) {
      this.el.chatlog.removeChild(this.el.chatlog.firstChild);
    }
    setTimeout(() => div.remove(), 8000);
  }

  // ---------- input wiring ----------
  bindKeys() {
    document.addEventListener('keydown', (e) => {
      const typing = document.activeElement === this.el.chatinput;
      if (typing) {
        if (e.key === 'Enter') {
          const line = this.el.chatinput.value.trim();
          this.closeChat();
          if (line.startsWith('/')) {
            const res = executeCommand(this.world, line, { player: this.player });
            this.log(res.message);
          } else if (line) {
            this.log(`<player> ${line}`);
          }
        } else if (e.key === 'Escape') {
          this.closeChat();
        }
        return;
      }
      if (e.key === 't' || e.key === 'T') {
        e.preventDefault();
        setTimeout(() => this.openChat(''), 0);
      } else if (e.key === '/') {
        e.preventDefault();
        this.openChat('/');
      } else if (e.key === 'e' || e.key === 'E') {
        if (this.el.chestui.style.display === 'block') this.closeChest();
        else this.toggleInventory();
      } else if (e.key === 'Escape') {
        if (this.el.chestui.style.display === 'block') this.closeChest();
        if (this.el.inventory.style.display === 'block') this.toggleInventory(false);
      } else if (e.key === 'F3') {
        e.preventDefault();
        this.el.debug.style.display = this.el.debug.style.display === 'block' ? 'none' : 'block';
      } else if (/^[1-9]$/.test(e.key)) {
        this.select(parseInt(e.key, 10) - 1);
      }
    });
    document.addEventListener('wheel', (e) => {
      if (this.player.paused || !this.player.enabled) return;
      this.select(this.selected + (e.deltaY > 0 ? 1 : -1));
    });
  }

  // ---------- per-frame ----------
  update(dt, extra) {
    this.frameCount++;
    this.frameTimer += dt;
    if (this.frameTimer >= 0.5) {
      this.fps = Math.round(this.frameCount / this.frameTimer);
      this.frameCount = 0;
      this.frameTimer = 0;
    }
    if (this.el.debug.style.display === 'block') {
      const p = this.player.pos;
      const heap = performance.memory
        ? `${Math.round(performance.memory.usedJSHeapSize / 1048576)} MB` : 'n/a';
      const biome = extra.generator
        ? BIOME_NAMES[extra.generator.biomeAt(Math.floor(p.x), Math.floor(p.z))] : '?';
      this.el.debug.textContent =
        `CMC debug (F3)\n` +
        `FPS ${this.fps}  heap ${heap}\n` +
        `pos ${p.x.toFixed(1)} ${p.y.toFixed(1)} ${p.z.toFixed(1)}  biome ${biome}\n` +
        `time ${this.world.timeOfDay}  seed ${this.world.seed}\n` +
        `chunks ${this.world.chunks.size} loaded / ${extra.meshCount} meshed\n` +
        `flying ${this.player.body.flying}  inWater ${this.player.body.inWater}`;
    }
    this.el.watertint.style.display = extra.cameraInWater ? 'block' : 'none';
    if (this.openChestPos) {
      // live-refresh so comparator experiments show immediately
      this.el.chestsignal.textContent = ` — comparator signal: ${
        this.world.getBlockEntity(...this.openChestPos)?.inv.comparatorSignal() ?? 0}`;
    }
  }
}
