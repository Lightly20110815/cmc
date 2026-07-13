/**
 * Deterministic scheduled-tick queue (Minecraft-style "block ticks").
 *
 * Components (repeaters, torches, water...) schedule a callback for a
 * position N game-ticks in the future. Entries fire in (time, insertion)
 * order, which keeps circuits deterministic.
 *
 * Handlers are registered per block id; when an entry fires the handler is
 * only invoked if the block at the position still has the scheduled id
 * (stale entries are dropped, like MC).
 */

const handlers = new Map(); // blockId -> (world, x, y, z, data) => void

export function registerScheduledHandler(blockId, fn) {
  handlers.set(blockId, fn);
}

export function getScheduledHandler(blockId) {
  return handlers.get(blockId);
}

export class TickScheduler {
  constructor() {
    /** @type {Array<{time:number,seq:number,x:number,y:number,z:number,id:number,data:any}>} */
    this.heap = [];
    this.seq = 0;
  }

  get size() {
    return this.heap.length;
  }

  /** Schedule block `id` at (x,y,z) to tick in `delay` game ticks. */
  schedule(time, x, y, z, id, delay, data = null) {
    const entry = { time: time + delay, seq: this.seq++, x, y, z, id, data };
    const h = this.heap;
    h.push(entry);
    let i = h.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (compare(h[p], h[i]) <= 0) break;
      [h[p], h[i]] = [h[i], h[p]];
      i = p;
    }
  }

  /** True if an entry for (x,y,z,id) is already pending. O(n) but n is small. */
  hasPending(x, y, z, id) {
    return this.heap.some((e) => e.x === x && e.y === y && e.z === z && e.id === id);
  }

  /** Pop all entries with time <= now, in deterministic order. */
  popDue(now) {
    const due = [];
    while (this.heap.length && this.heap[0].time <= now) {
      due.push(this._pop());
    }
    return due;
  }

  _pop() {
    const h = this.heap;
    const top = h[0];
    const last = h.pop();
    if (h.length) {
      h[0] = last;
      let i = 0;
      for (;;) {
        const l = i * 2 + 1, r = l + 1;
        let m = i;
        if (l < h.length && compare(h[l], h[m]) < 0) m = l;
        if (r < h.length && compare(h[r], h[m]) < 0) m = r;
        if (m === i) break;
        [h[m], h[i]] = [h[i], h[m]];
        i = m;
      }
    }
    return top;
  }
}

function compare(a, b) {
  return a.time - b.time || a.seq - b.seq;
}
