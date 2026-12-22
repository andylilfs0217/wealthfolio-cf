/**
 * rust_decimal's `round_dp` (half to even) on decimal strings, so serialized
 * values match upstream digit for digit. Fewer decimals than `dp` stay as written.
 */
export function roundDp(value: string, dp: number): string {
  const m = /^(-?)(\d*)(?:\.(\d*))?$/.exec(value.trim());
  if (!m) return value;
  const [, sign, int = "", frac = ""] = m;
  if (frac.length <= dp) return value;
  const digits = BigInt((int || "0") + frac.slice(0, dp));
  const rest = frac.slice(dp);
  const half = "5" + "0".repeat(rest.length - 1);
  const up = rest > half || (rest === half && digits % 2n === 1n);
  const n = (digits + (up ? 1n : 0n)).toString().padStart(dp + 1, "0");
  const out = dp ? `${n.slice(0, -dp)}.${n.slice(-dp)}` : n;
  return /^[0.]+$/.test(out) ? out : sign + out;
}
