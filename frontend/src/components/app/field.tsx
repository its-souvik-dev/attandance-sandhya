"use client";

import { CircleAlert, Search } from "lucide-react";
import { useId, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/cn";

type Shared = { label: string; error?: string; hint?: string; className?: string };

function Frame({ id, label, error, hint, className, children }: Shared & { id: string; children: React.ReactNode }) {
  return (
    <Field className={cn("min-w-0", className)} data-invalid={Boolean(error)}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children}
      {error ? <FieldError id={`${id}-note`}>{error}</FieldError> : hint && <FieldDescription id={`${id}-note`}>{hint}</FieldDescription>}
    </Field>
  );
}

const describe = (id: string, { error, hint }: Shared) => ({ id, "aria-invalid": Boolean(error), "aria-describedby": error || hint ? `${id}-note` : undefined });

export function TextField({ label, error, hint, className, ...input }: Shared & React.ComponentProps<"input">) {
  const id = useId();
  const shared = { label, error, hint, className };
  return <Frame id={id} {...shared}><Input {...input} {...describe(id, shared)} /></Frame>;
}

export function TextAreaField({ label, error, hint, className, ...input }: Shared & React.ComponentProps<"textarea">) {
  const id = useId();
  const shared = { label, error, hint, className };
  return <Frame id={id} {...shared}><Textarea {...input} {...describe(id, shared)} /></Frame>;
}

/** The device's own list, which is the easiest one to use on a phone. */
export function SelectField({ label, error, hint, className, ...select }: Shared & Omit<React.ComponentProps<"select">, "size">) {
  const id = useId();
  const shared = { label, error, hint, className };
  return <Frame id={id} {...shared}><NativeSelect {...select} {...describe(id, shared)} className="w-full" /></Frame>;
}

export function PasswordField({ label, error, hint, className, ...input }: Shared & React.ComponentProps<"input">) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const shared = { label, error, hint, className };
  return (
    <Frame id={id} {...shared}>
      <InputGroup>
        <InputGroupInput {...input} {...describe(id, shared)} type={visible ? "text" : "password"} autoCapitalize="none" spellCheck={false} />
        <InputGroupAddon align="inline-end">
          <InputGroupButton size="sm" onClick={() => setVisible(!visible)} aria-pressed={visible} aria-label={`Show ${label.toLowerCase()}`}>{visible ? "Hide" : "Show"}</InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </Frame>
  );
}

export function SearchField({ label, value, onChange, className }: { label: string; value: string; onChange: (value: string) => void; className?: string }) {
  return (
    <InputGroup className={cn("min-w-56 flex-1 basis-56", className)}>
      <InputGroupAddon><Search aria-hidden /></InputGroupAddon>
      <InputGroupInput type="search" value={value} maxLength={100} onChange={(e) => onChange(e.target.value)} aria-label={`Search by ${label.toLowerCase()}`} placeholder={label} />
    </InputGroup>
  );
}

export function FormError({ children }: { children?: string | null }) {
  return children ? <Alert variant="destructive" className="border-destructive/30 bg-destructive/5"><CircleAlert aria-hidden /><AlertDescription>{children}</AlertDescription></Alert> : null;
}
