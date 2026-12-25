// Mandatory nickname filter for multiplayer & leaderboard names (Playgama rule 4.1.12).
// Cannot be disabled by players. Falls back to safe culinary names when blank or flagged.
const SAFE_NAMES = [
  'Chef Olive',
  'Chef Saffron',
  'Chef Pepper',
  'Chef Ginger',
  'Chef Sage',
  'Chef Clove',
  'Chef Truffle',
  'Chef Thyme',
];

const BLOCKED_WORDS = [
  'fuck', 'shit', 'bitch', 'asshole', 'bastard', 'cunt', 'dick', 'cock', 'pussy',
  'whore', 'slut', 'nigger', 'nigga', 'faggot', 'retard', 'nazi', 'hitler',
  'rape', 'porn', 'sex', 'kill yourself', 'kys', 'blyat', 'suka', 'cyka',
  'хуй', 'пизд', 'еба', 'бля', 'сука', 'мудак',
  'puta', 'mierda', 'pendejo', 'verga', 'cabron', 'cono',
  'merde', 'putain', 'salope', 'connard',
  'scheisse', 'arsch', 'fotze', 'hure',
];

function normalizeForCheck(text) {
  return String(text || '')
    .toLowerCase()
    .replaceAll('0', 'o')
    .replaceAll('1', 'i')
    .replaceAll('3', 'e')
    .replaceAll('4', 'a')
    .replaceAll('5', 's')
    .replaceAll('@', 'a')
    .replaceAll('$', 's')
    .replace(/[\s._\-*]+/g, ' ')
    .trim();
}

export function pickSafeFallbackName(seedStr = 'chef') {
  let h = 2166136261;
  for (const ch of String(seedStr)) {
    h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  }
  return SAFE_NAMES[(h >>> 0) % SAFE_NAMES.length];
}

export function sanitizeDisplayName(rawName, seedFallback = 'chef') {
  const cleaned = String(rawName || '')
    .replace(/[\x00-\x1f\x7f<>]/g, '')
    .trim()
    .slice(0, 16);

  if (!cleaned) return pickSafeFallbackName(seedFallback);

  const normalized = normalizeForCheck(cleaned);
  const compact = normalized.replace(/\s+/g, '');
  for (const bad of BLOCKED_WORDS) {
    if (normalized.includes(bad)) {
      return pickSafeFallbackName(seedFallback);
    }
    if (!bad.includes(' ') && bad.length >= 4 && compact.includes(bad)) {
      return pickSafeFallbackName(seedFallback);
    }
  }
  return cleaned;
}
