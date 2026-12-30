import { expect, it } from "vitest";
import { generateDefaultPassword } from "@/features/people/default-password";

it("generates readable default passwords that differ every time", () => {
  const made = Array.from({ length: 200 }, () => generateDefaultPassword());
  for (const password of made) expect(password).toMatch(/^[a-hjkmnp-z2-9]{4}(-[a-hjkmnp-z2-9]{4}){2}$/);
  expect(new Set(made).size).toBe(200);
});
