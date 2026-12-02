const SCALE = 9;
const FACTOR = 10n ** BigInt(SCALE);

export function parseDecimal(input) {
  const text = String(input).trim();
  const match = /^(-)?(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) throw new Error(`Not an exact decimal: ${JSON.stringify(input)}`);
  const [, sign, whole, fraction = ""] = match;
  if (fraction.length > SCALE) throw new Error(`Too many decimal places: ${text}`);
  const units = BigInt(whole) * FACTOR + BigInt(fraction.padEnd(SCALE, "0") || "0");
  return sign ? -units : units;
}

export const isDecimal = (input) => /^-?\d+(?:\.\d+)?$/.test(String(input).trim());

export function multiply(a, b) {
  const product = parseDecimal(a) * parseDecimal(b);
  if (product % FACTOR !== 0n) throw new Error(`Product of ${a} and ${b} is not exact at ${SCALE} places`);
  return format(product / FACTOR);
}

export function scale(value, power) {
  const units = parseDecimal(value);
  const shifted = power >= 0 ? units * 10n ** BigInt(power) : units / 10n ** BigInt(-power);
  if (power < 0 && units % 10n ** BigInt(-power) !== 0n) throw new Error(`Scaling ${value} by 1e${power} loses precision`);
  return format(shifted);
}

export function format(units) {
  const negative = units < 0n;
  const abs = negative ? -units : units;
  const whole = abs / FACTOR;
  const fraction = (abs % FACTOR).toString().padStart(SCALE, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

export function compare(a, b) {
  const x = parseDecimal(a);
  const y = parseDecimal(b);
  return x === y ? 0 : x < y ? -1 : 1;
}

export function holds(left, op, right) {
  const c = compare(left, right);
  switch (op) {
    case ">=": return c >= 0;
    case ">": return c > 0;
    case "<=": return c <= 0;
    case "<": return c < 0;
    default: throw new Error(`Unknown comparison ${op}`);
  }
}

export function daysBetween(from, to) {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  if (!Number.isFinite(ms)) throw new Error(`Bad dates ${from} → ${to}`);
  return Math.round(ms / 86_400_000);
}

export function addDays(date, days) {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
