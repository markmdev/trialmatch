const HEAD = (word) => new RegExp(String.raw`^\s*(?:[#*_\-•]+\s*)?(?:(?:the )?(?:key|main|major|general|principal)\s+)?${word}(?:\s+(?:criteria|criterion|critieria|critera)\b|\s*:\s*$)`, "i");
const INCLUSION = HEAD("inclusion");
const EXCLUSION = HEAD("exclusion");
const PLAIN_TAIL = /^\s*(?:[#*_\-•]+\s*)?(?:(?:the )?(?:key|main|major|general|principal)\s+)?(?:inclusion|exclusion)(?:\s+(?:criteria|criterion|critieria|critera))?\s*(?::|include(?:s)?,? but (?:are|is) not limited to,? the following:?|(?:are|is) as follows:?|[*_#]+)?\s*[*_#]*\s*$/i;
const BULLET = /^(?:[*•\-–]\s+)?(?:(?:\(?\d{1,2}(?:\.\d{1,2})?\\?[.)）]|（\d{1,2}）|\(?[a-z]\\?[.)]|\(?[ivx]{1,4}[.)])\s*)?/i;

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
    const kind = raw.length < 120 && (INCLUSION.test(raw) ? "inclusion" : EXCLUSION.test(raw) ? "exclusion" : null);
    if (kind) {
      section = kind;
      units.push({ section, start, end, text: raw, heading: true, scoped: !PLAIN_TAIL.test(raw) });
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
