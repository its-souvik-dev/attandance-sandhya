import { expect, it } from "vitest";
import { pdfOf } from "@/features/payouts/pdf";

it("points at every object and keeps the picture byte for byte", async () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0, 10, 13, 200, 0xff, 0xd9]);
  const file = Buffer.from(await pdfOf(jpeg, { width: 2, height: 3, title: "Payout bill PAY-00001 (x)" }).arrayBuffer());
  const text = file.toString("latin1");
  const start = Number(/startxref\n(\d+)/.exec(text)![1]);
  expect(text.slice(start, start + 4)).toBe("xref");
  const offsets = [...text.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  expect(offsets).toHaveLength(6);
  offsets.forEach((at, i) => expect(text.slice(at, at + 7)).toBe(`${i + 1} 0 obj`));
  expect(file.includes(Buffer.from(jpeg))).toBe(true);
  expect(text).toContain("/Title (Payout bill PAY-00001 x)");
});
