const readAscii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

export const isSha256 = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{64}$/.test(value);

export function sniffImage(bytes: Uint8Array): string | null {
  if (bytes[0] === 0x89 && readAscii(bytes, 1, 4) === "PNG") return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length > 11 && readAscii(bytes, 0, 4) === "RIFF" && readAscii(bytes, 8, 12) === "WEBP") {
    return "image/webp";
  }
  return null;
}

// Trimmed name of up to 30 characters, or empty
export const cleanName = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 30) : "");

export const isDuplicateNameError = (error: unknown) => String(error).includes("UNIQUE constraint failed");
