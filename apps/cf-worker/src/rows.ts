type Row = Record<string, unknown>;

const camelKey = (k: string) => k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

/**
 * Stored text -> chrono's NaiveDateTime serde form (`%Y-%m-%dT%H:%M:%S%.f`).
 * The table holds `2026-09-06 19:35:15`, `…+00:00` and `…Z`; a UTC suffix is dropped.
 * shortcut: a non-zero offset is left as stored; port diesel's conversion when a naive column has one (none today).
 */
export function naive(v: unknown): unknown {
  if (typeof v !== "string") return v;
  const m = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?(Z|\+00:?00)?$/.exec(v);
  if (!m) return v;
  const frac = (m[3] ?? "").replace(/0+$/, "");
  const digits = frac.length === 0 ? 0 : frac.length <= 3 ? 3 : frac.length <= 6 ? 6 : 9;
  return `${m[1]}T${m[2]}${digits ? "." + frac.padEnd(digits, "0") : ""}`;
}

export interface Cols {
  bool?: readonly string[];
  json?: readonly string[];
  naive?: readonly string[];
}

/** snake_case D1 row -> the camelCase shape upstream serde emits; SQLite stores bools as 0/1. */
export function camel<T = Row>(row: Row, cols: Cols = {}): T {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    out[camelKey(k)] =
      v === null
        ? null
        : cols.bool?.includes(k)
          ? v === 1 || v === "1" || v === true
          : cols.json?.includes(k) && typeof v === "string"
            ? JSON.parse(v)
            : cols.naive?.includes(k)
              ? naive(v)
              : v;
  }
  return out as T;
}

export async function all<T = Row>(
  db: D1Database,
  sql: string,
  ...params: unknown[]
): Promise<T[]> {
  return (
    await db
      .prepare(sql)
      .bind(...params)
      .all<T>()
  ).results;
}

/** RFC 3339 text -> chrono DateTime<Utc> serde form (`…Z`, fraction trimmed to 3/6/9 digits). */
export function utc(v: string): string {
  const m = /^(.+?T\d\d:\d\d:\d\d)(?:\.(\d{1,9}))?(Z|[+-]\d\d:\d\d)$/.exec(v);
  if (!m) return v;
  const frac = (m[2] ?? "").replace(/0+$/, "");
  const digits = frac.length === 0 ? 0 : frac.length <= 3 ? 3 : frac.length <= 6 ? 6 : 9;
  const whole = m[3] === "Z" || m[3] === "+00:00" ? m[1] : new Date(`${m[1]}${m[3]}`).toISOString().slice(0, 19);
  return `${whole}${digits ? "." + frac.padEnd(digits, "0") : ""}Z`;
}
