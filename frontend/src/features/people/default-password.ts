/** No 0/O or 1/l/i, because these are read out and typed by hand. */
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

export function generateDefaultPassword(random: (bytes: Uint8Array<ArrayBuffer>) => Uint8Array = (b) => crypto.getRandomValues(b)) {
  const letters: string[] = [];
  const limit = 256 - (256 % ALPHABET.length);
  while (letters.length < 12) {
    for (const byte of random(new Uint8Array(24))) if (byte < limit && letters.length < 12) letters.push(ALPHABET[byte % ALPHABET.length]!);
  }
  return [0, 4, 8].map((i) => letters.slice(i, i + 4).join("")).join("-");
}
