/** The 21 characters of an id that the same parts always name again. */
export async function derivedSuffix(
  parts: readonly (string | number)[],
): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(parts)),
  );
  const hex = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  return BigInt(`0x${hex}`).toString(36).padStart(21, "0").slice(0, 21);
}
