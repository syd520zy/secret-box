export const passwordGroups = {
  upper: "ABCDEFGHIJKLMNOPQRSTUVWXYZ", lower: "abcdefghijklmnopqrstuvwxyz",
  digits: "0123456789", symbols: "!@#$%^&*()-_=+[]{}:,.?",
};

function randomIndex(size: number): number {
  const random = new Uint32Array(1);
  const ceiling = Math.floor(2 ** 32 / size) * size;
  do { globalThis.crypto.getRandomValues(random); } while (random[0] >= ceiling);
  return random[0] % size;
}

export function generatePassword(length: number, groups: string[]): string {
  if (!Number.isInteger(length) || length < 8 || length > 128) throw new Error("密码长度需要为 8～128 位整数");
  if (!groups.length || groups.some(group => !group.length)) throw new Error("请至少选择一种字符类型");
  const pool = groups.join("");
  const result = groups.map(group => group[randomIndex(group.length)]);
  while (result.length < length) result.push(pool[randomIndex(pool.length)]);
  for (let index = result.length - 1; index > 0; index--) {
    const target = randomIndex(index + 1);
    [result[index], result[target]] = [result[target], result[index]];
  }
  return result.join("");
}

export function fieldId(): string {
  return Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), value => value.toString(16).padStart(2, "0")).join("");
}

export function safeWebsite(value: string): string | undefined {
  try { const url = new URL(value); if (["https:", "http:"].includes(url.protocol)) return url.href; }
  catch { /* The caller displays a field-level error for invalid URLs. */ }
}

export function isSensitive(category: string, key: string): boolean {
  return ({ account: ["password", "two_factor"], document: ["document_number"], card: ["number", "cvv", "pin"] } as Record<string, string[]>)[category]?.includes(key) || false;
}
