/** Copy an object without the given keys. Used when projecting server rows to clients. */
export function omit<T extends object, K extends keyof T>(row: T, keys: readonly K[]): Omit<T, K> {
  const copy = { ...row } as Record<string, unknown>;
  for (const key of keys) delete copy[String(key)];
  return copy as Omit<T, K>;
}
