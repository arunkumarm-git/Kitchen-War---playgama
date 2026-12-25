// Pure cosmetic unlock catalog (zero pay-to-win stats; free play-earned Coins or milestones only).
export const COSMETIC_SLOTS = {
  PAN: 'pan',
  RING: 'ring',
  SPLAT: 'splat',
};

export const COSMETICS = {
  pan: [
    { id: 'iron', name: 'Cast Iron', tint: null, cost: 0, unlockText: 'Starter' },
    { id: 'copper', name: 'Copper', tint: 0xf4a261, cost: 200, unlockLevel: 3, unlockText: '200 or Lv.3' },
    { id: 'gold', name: 'Royal Gold', tint: 0xffd54f, cost: 450, unlockLevel: 6, unlockText: '450 or Lv.6' },
    { id: 'jade', name: 'Jade Wok', tint: 0x66bb6a, cost: 650, unlockWins: 5, unlockText: '650 or 5 Wins' },
    { id: 'volcanic', name: 'Volcanic', tint: 0xff7043, cost: 850, unlockKills: 25, unlockText: '850 or 25 KO' },
    { id: 'frost', name: 'Glacier', tint: 0x80deea, cost: 1100, unlockLevel: 10, unlockText: '1100 or Lv.10' },
  ],
  ring: [
    { id: 'sunbeam', name: 'Sunbeam', color: 0xffe066, cost: 0, unlockText: 'Starter' },
    { id: 'mint', name: 'Fresh Mint', color: 0x5fd36b, cost: 180, unlockText: '180 Coins' },
    { id: 'crimson', name: 'Chilli Ring', color: 0xff5252, cost: 320, unlockText: '320 Coins' },
    { id: 'royal', name: 'Royal Plum', color: 0xc084fc, cost: 520, unlockLevel: 5, unlockText: '520 or Lv.5' },
    { id: 'sky', name: 'Ice Ring', color: 0x7ad3f0, cost: 720, unlockWins: 8, unlockText: '720 or 8 Wins' },
  ],
  splat: [
    { id: 'classic', name: 'Marinara', tint: null, cost: 0, unlockText: 'Starter' },
    { id: 'mustard', name: 'Dijon', tint: 0xffca28, cost: 220, unlockText: '220 Coins' },
    { id: 'berry', name: 'Berry Glaze', tint: 0xd81b60, cost: 300, unlockText: '300 Coins' },
    { id: 'pesto', name: 'Basil Pesto', tint: 0x66bb6a, cost: 480, unlockText: '480 Coins' },
    { id: 'truffle', name: 'Black Truffle', tint: 0x5c4a55, cost: 650, unlockKills: 30, unlockText: '650 or 30 KO' },
  ],
};

export function getCosmeticById(slot, id) {
  const list = COSMETICS[slot] || [];
  return list.find((c) => c.id === id) || list[0];
}

export function getAllCosmeticsFlat() {
  const all = [];
  for (const slot of Object.keys(COSMETICS)) {
    for (const item of COSMETICS[slot]) {
      all.push({ slot, ...item });
    }
  }
  return all;
}

export function isMilestoneMet(item, profile) {
  if (!item || !profile) return false;
  if (item.cost === 0) return true;
  if (item.unlockLevel && profile.level >= item.unlockLevel) return true;
  if (item.unlockWins && profile.totalWins >= item.unlockWins) return true;
  if (item.unlockKills && profile.totalKills >= item.unlockKills) return true;
  return false;
}
