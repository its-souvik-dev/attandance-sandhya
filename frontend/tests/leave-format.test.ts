import { expect, it } from "vitest";
import { formatDays, formatPeriod } from "@/features/leave/format";

const period = (startsOn: string, endsOn = startsOn, halfDay: "FIRST" | "SECOND" | null = null) => formatPeriod({ startsOn, endsOn, halfDay });

it("writes a period without repeating month or year", () => {
  expect(period("2027-01-04", "2027-01-06")).toBe("Mon 4 to Wed 6 January 2027");
  expect(period("2027-01-29", "2027-02-02")).toBe("Fri 29 January to Tue 2 February 2027");
  expect(period("2026-12-31", "2027-01-02")).toBe("Thu 31 December 2026 to Sat 2 January 2027");
  expect(period("2026-12-30", undefined, "SECOND")).toBe("Wed 30 December 2026, second half");
});
it("names amounts", () => expect([0.5, 1, 2.5].map(formatDays)).toEqual(["Half a day", "1 day", "2.5 days"]));
