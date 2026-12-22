export function parseHttpUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:"
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function isHttpUrl(value: string): boolean {
  return value === "" || parseHttpUrl(value) !== null;
}
