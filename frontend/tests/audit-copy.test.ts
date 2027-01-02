import { expect, it } from "vitest";
import { actionOf, factsOf } from "@/features/audit/copy";
import { formatMoney } from "@/lib/money";

it("writes changes in words and never shows a personal value", () => {
  const facts = factsOf({ action: "employee.updated", subject: null, workDate: null, details: { changes: { Team: { from: null, to: "Design" }, "Food per day": { from: null, to: 150.5 }, Phone: null } } });
  expect(facts).toEqual(["Team: none to Design", "Food per day: company amount to ₹150.50", "Phone changed"]);
});
it("reads entries written before changes were recorded, and actions it doesn't know", () => {
  expect(factsOf({ action: "employee.updated", subject: null, workDate: null, details: { fullName: "Asha" } })).toEqual([]);
  expect(actionOf({ action: "report.exported" })).toBe("Report exported");
});
it("says what was exported and how food cost changed", () => {
  expect(factsOf({ action: "attendance.exported", subject: null, workDate: null, details: { from: "2026-12-01", to: "2026-12-30", panel: "manager" } })).toEqual(["1 Dec 2026 to 30 Dec 2026", "Managers only"]);
  expect(factsOf({ action: "attendance.food_changed", subject: null, workDate: "2026-12-30", details: { changes: { "Food cost": { from: null, to: 80 } } } })).toEqual(["30 Dec 2026", "Food cost: none to ₹80"]);
});
it("names the payout bill and its total", () => {
  expect(factsOf({ action: "payout.created", subject: null, workDate: "2026-12-30", details: { bill: "PAY-00001", total: 680 } })).toEqual(["30 Dec 2026", "PAY-00001, ₹680"]);
});
it("groups rupees the Indian way", () => expect([120000, 0, 99.05].map(formatMoney)).toEqual(["₹1,20,000", "₹0", "₹99.05"]));
