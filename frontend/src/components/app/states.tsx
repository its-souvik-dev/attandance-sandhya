import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { messageOf } from "@/services/api/client";
import { FormError } from "./field";

/** Grey rows where the content will be. The words are for screen readers. */
export function Loading({ rows = 3, children }: { rows?: number; children: React.ReactNode }) {
  return (
    <div role="status" className="grid w-full gap-3 py-2">
      <span className="sr-only">{children}</span>
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className={cn("h-9", i % 3 === 2 && "w-2/3")} />)}
    </div>
  );
}

export function Nothing({ title, children, className }: { title: string; children?: React.ReactNode; className?: string }) {
  return (
    <Empty className={cn("border py-12", className)}>
      <EmptyHeader><EmptyTitle>{title}</EmptyTitle>{children && <EmptyDescription>{children}</EmptyDescription>}</EmptyHeader>
    </Empty>
  );
}

export const Failed = ({ error, retry }: { error: Error; retry: () => void }) => (
  <div className="grid max-w-md justify-items-start gap-4"><FormError>{messageOf(error)}</FormError><Button variant="outline" onClick={retry}>Try again</Button></div>
);

/** Colour comes from the text colour in `tone`, so words and tint always belong together. */
export const Status = ({ tone, className, ...props }: { tone: string } & React.ComponentProps<typeof Badge>) => <Badge variant="outline" className={cn("h-6 border-transparent bg-current/10 px-2.5", tone, className)} {...props} />;

export function PageHeader({ title, description, children }: { title: string; description?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {children && <div className="flex flex-wrap gap-2">{children}</div>}
    </header>
  );
}
