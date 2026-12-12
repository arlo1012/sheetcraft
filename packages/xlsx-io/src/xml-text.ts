const NAMED_XML_ENTITIES: Record<string, string> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  quot: '"',
};

/** Single-pass XML character and predefined entity decoder. */
export function decodeXmlEntities(value: string): string {
  if (!value.includes("&")) return value;
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|apos|gt|lt|quot);/gi, (entity, token: string) => {
    const normalized = token.toLowerCase();
    const named = NAMED_XML_ENTITIES[normalized];
    if (named !== undefined) return named;
    const codePoint = normalized.startsWith("#x")
      ? Number.parseInt(normalized.slice(2), 16)
      : Number.parseInt(normalized.slice(1), 10);
    return Number.isSafeInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
      ? String.fromCodePoint(codePoint)
      : entity;
  });
}

/** Escape the five predefined entities without normalizing whitespace. */
export function escapeXml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[character]!,
  );
}

/** Theme and style fields preserve numeric references and nonstandard entity casing. */
export function decodeNamedXmlEntities(value: string): string {
  return value.replace(/&(amp|lt|gt|quot|apos);/g, (_, name: string) => NAMED_XML_ENTITIES[name]!);
}

export function rawAttribute(attributes: string, name: string): string | undefined {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\b${escaped}\\s*=\\s*(["'])([\\s\\S]*?)\\1`, "i").exec(attributes)?.[2];
}

export function attribute(attributes: string, name: string): string | undefined {
  const value = rawAttribute(attributes, name);
  return value === undefined ? undefined : decodeXmlEntities(value);
}

export function namedAttribute(attributes: string, name: string): string | undefined {
  const value = rawAttribute(attributes, name);
  return value === undefined ? undefined : decodeNamedXmlEntities(value);
}
