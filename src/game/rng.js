// Deterministic Mulberry32 PRNG so offline mode & multiplayer host stay reproducible.
export function createRng(seed = 1337) {
  let state = seed >>> 0;
  return {
    next() {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    range(min, max) {
      return min + (max - min) * this.next();
    },
    int(min, maxInclusive) {
      return Math.floor(this.range(min, maxInclusive + 1));
    },
    pick(list) {
      return list[Math.floor(this.next() * list.length)];
    },
    getState() {
      return state >>> 0;
    },
    setState(nextState) {
      state = nextState >>> 0;
    },
  };
}
