import type { FieldErrors, UseFormRegister } from "react-hook-form";
import { z } from "zod";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { TextField } from "@/components/app/field";
import type { Employee } from "@/services/api/client";

const phone = z.string().trim().regex(/^(\+?[0-9][0-9 ()-]{5,18}[0-9])?$/, "Enter a phone number, such as +91 98765 43210");
/** The same rules as the server, so mistakes show beside the field. The server checks them again. */
export const personalFields = {
  phone, email: z.union([z.literal(""), z.email("Enter a valid email address").max(200)]), dateOfBirth: z.string(),
  address: z.string().trim().max(500), emergencyName: z.string().trim().max(120), emergencyPhone: phone,
};
type Personal = z.infer<z.ZodObject<typeof personalFields>>;
const KEYS = Object.keys(personalFields) as (keyof Personal)[];

export const personalDefaults = (person?: Employee) => Object.fromEntries(KEYS.map((key) => [key, person?.[key] ?? ""])) as Personal;
export const personalBody = (values: Personal) => Object.fromEntries(KEYS.map((key) => [key, values[key] || null])) as Record<keyof Personal, string | null>;

export function PersonalInputs<T extends Personal>({ register, errors }: { register: UseFormRegister<T>; errors: FieldErrors<T> }) {
  // Forms that include these fields differ in the rest; only the shared part is used here.
  const [on, wrong] = [register as unknown as UseFormRegister<Personal>, errors as FieldErrors<Personal>];
  return (
    <FieldSet className="border-t pt-5">
      <FieldLegend variant="label" className="float-left">Personal details</FieldLegend>
      <div className="grid items-start gap-4 min-[26rem]:grid-cols-2">
        <TextField label="Phone" type="tel" error={wrong.phone?.message} {...on("phone")} />
        <TextField label="Date of birth" type="date" error={wrong.dateOfBirth?.message} {...on("dateOfBirth")} />
      </div>
      <TextField label="Email" type="email" error={wrong.email?.message} {...on("email")} />
      <TextField label="Address" error={wrong.address?.message} {...on("address")} />
      <div className="grid items-start gap-4 min-[26rem]:grid-cols-2">
        <TextField label="Emergency contact" error={wrong.emergencyName?.message} {...on("emergencyName")} />
        <TextField label="Their phone" type="tel" error={wrong.emergencyPhone?.message} {...on("emergencyPhone")} />
      </div>
    </FieldSet>
  );
}
