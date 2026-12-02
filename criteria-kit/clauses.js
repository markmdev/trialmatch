const INCLUSION = /^\s*(?:[#*_\-•]+\s*)?(?:key\s+)?inclusion\s+criteria\b/i;
const EXCLUSION = /^\s*(?:[#*_\-•]+\s*)?(?:key\s+)?exclusion\s+criteria\b/i;
const BULLET = /^(?:[*•\-–]\s+)?(?:(?:\(?\d{1,2}(?:\.\d{1,2})?\\?[.)）]|（\d{1,2}）|\(?[a-z]\\?[.)]|\([ivx]{1,4}\))\s*)?/i;

export function splitClauses(text) {
  const units = [];
  let section = "unknown";
  let offset = 0;
  for (const line of text.split("\n")) {
    const start = offset + (line.length - line.trimStart().length);
    const end = offset + line.trimEnd().length;
    offset += line.length + 1;
    if (end <= start) continue;
    const raw = text.slice(start, end);
    if (INCLUSION.test(raw) && raw.length < 80) {
      section = "inclusion";
      units.push({ section, start, end, text: raw, heading: true });
      continue;
    }
    if (EXCLUSION.test(raw) && raw.length < 80) {
      section = "exclusion";
      units.push({ section, start, end, text: raw, heading: true });
      continue;
    }
    units.push({ section, start, end, text: raw, heading: false });
  }
  return units;
}

export function normalize(raw) {
  return raw
    .replace(BULLET, "")
    .replace(/\\([<>\[\]^*_~#.()-])/g, "$1")
    .replace(/=\s*</g, "≤")
    .replace(/<\s*=|≦/g, "≤")
    .replace(/>\s*=|≧/g, "≥")
    .replace(/\bgreater than or equal to\s*\(?≥?\)?\s*/gi, "≥ ")
    .replace(/\bless than or equal to\s*\(?≤?\)?\s*/gi, "≤ ")
    .replace(/\s+/g, " ")
    .replace(/[\s.;,]+$/, "")
    .trim();
}
