/**
 * Accepts 148115.18, 148,115.18, 148.115,18, and 148 115.18.
 * A comma or dot is the decimal mark when it is the last separator and is followed by 1 or 2 digits.
 * Otherwise it is a thousands separator.
 */
export function parseDecimalInput(raw: string, options?: { allowNegative?: boolean }): number | null {
  let text = raw.trim().replace(/[\s\u00a0]/g, "");
  if (!text) return null;

  let sign = 1;
  if (text.startsWith("+")) text = text.slice(1);
  if (text.startsWith("-")) {
    if (!options?.allowNegative) return null;
    sign = -1;
    text = text.slice(1);
  }
  if (!text) return null;

  const lastComma = text.lastIndexOf(",");
  const lastDot = text.lastIndexOf(".");
  if (lastComma >= 0 && lastDot >= 0) {
    text = lastComma > lastDot ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
  } else if (lastComma >= 0) {
    const fraction = text.slice(lastComma + 1);
    const groups = text.split(",");
    text = groups.length > 2 || fraction.length === 3 ? text.replace(/,/g, "") : text.replace(",", ".");
  } else if ((text.match(/\./g) ?? []).length > 1) {
    text = text.replace(/\./g, "");
  }

  if (!/^\d+(\.\d+)?$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isFinite(value)) return null;
  return sign * value;
}

/** Largest value that fits Decimal(15, 2). */
export const MAX_MONEY_AMOUNT = 9_999_999_999_999.99;

export function parseMoneyInput(raw: string): number | null {
  const value = parseDecimalInput(raw);
  if (value == null || value < 0 || value > MAX_MONEY_AMOUNT) return null;
  return value;
}
