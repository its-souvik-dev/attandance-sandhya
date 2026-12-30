import { z } from "zod";

export const employeeCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{1,31}$/, "Use 2 to 32 letters, numbers, dashes or underscores");
export const defaultPassword = z.string().min(8, "Use at least 8 characters").max(128);
export const chosenPassword = z.string().min(10, "Use at least 10 characters").max(128);
export const panel = z.enum(["admin", "manager", "employee"]);
export const failure = z.object({ error: z.object({ code: z.string(), message: z.string(), requestId: z.string(), details: z.record(z.string(), z.unknown()) }) });
export const errors = { "4xx": failure, "5xx": failure } as const;
export const isUuid = (value: string) => z.uuid().safeParse(value).success;
/** Real calendar dates the database and the business both understand. */
export const inputDate = z.iso.date("Enter a valid date").refine((value) => value >= "1900-01-01" && value <= "2100-12-31", "Enter a date between 1900 and 2100");
/** Money with at most two decimals. */
export const money = z.number().min(0, "Can't be negative").max(100_000, "At most 1,00,000").refine((value) => Math.abs(value * 100 - Math.round(value * 100)) < 1e-6, "Use at most two decimals");
export const idParams = z.object({ id: z.uuid() });
