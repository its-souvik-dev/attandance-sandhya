import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/cn";

type Column = string | { label: string; right?: boolean; hidden?: boolean; cell?: React.ReactNode };

/** From tablet width up, a row's buttons stay in view while the rest scrolls under them. */
const pinned = "md:sticky md:right-0 md:bg-card md:[tr:hover>&]:bg-[color-mix(in_srgb,var(--muted)_50%,var(--card))] md:[tr[data-state=selected]>&]:bg-muted";
export { TableRow as Row };

/** Wide tables scroll inside their own frame, so the page itself never moves sideways. */
export function DataTable({ label, head, children }: { label: string; head: Column[]; children: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      {/* Separate borders, because a pinned cell would paint over shared ones. */}
      <Table aria-label={label} className="border-separate border-spacing-0">
        <TableHeader className="bg-muted/60">
          <TableRow className="hover:bg-transparent">
            {head.map((column) => {
              const { label: text, right = false, hidden = false, cell } = typeof column === "string" ? { label: column } : column;
              return <TableHead key={text} scope="col" className={cn("border-b px-3 text-muted-foreground first:pl-4 last:pr-4", right && "text-right")}>{cell ?? (hidden ? <span className="sr-only">{text}</span> : text)}</TableHead>;
            })}
          </TableRow>
        </TableHeader>
        <TableBody className="[&>tr:last-child>td]:border-b-0">{children}</TableBody>
      </Table>
    </div>
  );
}

export const Cell = ({ right = false, className, ...props }: React.ComponentProps<"td"> & { right?: boolean }) => <TableCell className={cn("border-b px-3 py-2.5 first:pl-4 last:pr-4", right && "text-right tabular-nums", className)} {...props} />;

export const ActionCell = ({ children }: { children: React.ReactNode }) => <Cell className={pinned}><span className="flex justify-end gap-1">{children}</span></Cell>;
