import { describe, expect, it } from "vitest";
import { compress, MAX_BYTES } from "@/features/camera/compress";
import { problemFrom } from "@/features/camera/problems";

const blob = (type: string, size: number) => new Blob([new Uint8Array(Math.round(size))], { type });

describe("photo compression", () => {
  it("keeps WebP and stops at the first quality under 200 KB", async () => {
    const result = await compress(async (type, quality) => blob(type, quality * 280_000));
    expect(result.type).toBe("image/webp");
    expect(result.size).toBe(196_000);
  });
  it("switches to JPEG when the browser silently returns PNG, as Safari does", async () => {
    const result = await compress(async (type, quality) => (type === "image/webp" ? blob("image/png", 20_000) : blob(type, quality * 60_000)));
    expect(result.type).toBe("image/jpeg");
    expect(result.size).toBeLessThanOrEqual(MAX_BYTES);
  });
  it("shrinks the picture rather than dropping below the quality floor", async () => {
    const seen: number[] = [];
    const result = await compress(async (type, quality, scale) => { seen.push(quality); return blob(type, 500_000 * quality * scale * scale); });
    expect(Math.min(...seen)).toBe(0.5);
    expect(result.size).toBeLessThanOrEqual(MAX_BYTES);
  });
  it("never lets a photo over the limit through", async () => {
    await expect(compress(async (type) => blob(type, MAX_BYTES + 1))).rejects.toThrow("PHOTO_TOO_LARGE");
  });
  it("maps browser errors to a next step", () => {
    expect(problemFrom(new DOMException("", "NotAllowedError"))).toBe("denied");
    expect(problemFrom(new DOMException("", "NotReadableError"))).toBe("busy");
    expect(problemFrom(new TypeError())).toBe("unsupported");
  });
});
