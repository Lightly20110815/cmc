/**
 * Simple slot-based inventory (used by chests). Comparator signal follows the
 * vanilla formula: floor(1 + fillRatio * 14) when non-empty, 0 when empty,
 * where fillRatio = sum(count / maxStack) / slotCount.
 */
export const MAX_STACK = 64;

export class Inventory {
  constructor(size) {
    this.size = size;
    /** @type {Array<{id:number,count:number}|null>} */
    this.slots = new Array(size).fill(null);
    this.onChange = null; // hook, used to trigger comparator updates
  }

  getSlot(i) {
    return this.slots[i];
  }

  setSlot(i, id, count) {
    if (count <= 0 || id === 0) {
      this.slots[i] = null;
    } else {
      this.slots[i] = { id, count: Math.min(count, MAX_STACK) };
    }
    if (this.onChange) this.onChange();
  }

  clearSlot(i) {
    this.setSlot(i, 0, 0);
  }

  isEmpty() {
    return this.slots.every((s) => s === null);
  }

  fillRatio() {
    let sum = 0;
    for (const s of this.slots) {
      if (s) sum += s.count / MAX_STACK;
    }
    return sum / this.size;
  }

  comparatorSignal() {
    if (this.isEmpty()) return 0;
    return Math.floor(1 + this.fillRatio() * 14);
  }

  serialize() {
    return this.slots.map((s) => (s ? [s.id, s.count] : 0));
  }

  static deserialize(data) {
    const inv = new Inventory(data.length);
    data.forEach((s, i) => {
      if (s) inv.slots[i] = { id: s[0], count: s[1] };
    });
    return inv;
  }
}
