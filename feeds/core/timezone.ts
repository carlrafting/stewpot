/** True when value is a supported IANA timezone identifier. */
export function isReaderTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || !value || /^[+-]/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

const cookieValue = (request: Request, name: string) =>
  request.headers.get("cookie")
    ?.split(";")
    .map((cookie) => cookie.trim())
    .find((cookie) => cookie.startsWith(`${name}=`))
    ?.slice(name.length + 1);

export function hasReaderTimeZoneOverride(request: Request): boolean {
  return isReaderTimeZone(cookieValue(request, "feeds-timezone"));
}

/** Resolves an explicit timezone override, then the browser's detected zone. */
export function resolveReaderTimeZone(request: Request): string {
  const preference = cookieValue(request, "feeds-timezone");
  if (isReaderTimeZone(preference)) return preference;
  const browser = cookieValue(request, "feeds-browser-timezone");
  if (isReaderTimeZone(browser)) return browser;
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export function readerTimeZoneCookie(
  timeZone: string,
  secure: boolean,
): string {
  return `feeds-timezone=${timeZone}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly${
    secure ? "; Secure" : ""
  }`;
}

export function clearReaderTimeZoneCookie(secure: boolean): string {
  return `feeds-timezone=; Path=/; Max-Age=0; SameSite=Lax; HttpOnly${
    secure ? "; Secure" : ""
  }`;
}

export function browserTimeZoneCookie(
  timeZone: string,
  secure: boolean,
): string {
  return `feeds-browser-timezone=${timeZone}; Path=/; SameSite=Lax; HttpOnly${
    secure ? "; Secure" : ""
  }`;
}
