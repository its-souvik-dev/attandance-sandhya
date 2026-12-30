"use client";

import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/cn";

/** A dialog that is open for as long as it is rendered. Long forms scroll inside it. */
export function Modal({ title, description, wide = false, onClose, children }: { title: string; description: string; wide?: boolean; onClose: () => void; children: React.ReactNode }) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={cn("block max-h-[92dvh] overflow-y-auto p-5 sm:p-6", wide ? "sm:max-w-5xl" : "sm:max-w-lg")}>
        <DialogHeader className="pr-10">
          <DialogTitle className="text-lg leading-snug font-semibold">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
