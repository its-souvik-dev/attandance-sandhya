import { Check, CircleX, Clock, MessageCircleQuestion } from "lucide-react";
import type { DayDetail } from "@/services/api/client";

export const APPROVAL: Record<DayDetail["approval"], { label: string; tone: string; icon: typeof Check }> = {
  NOT_READY: { label: "In progress", tone: "text-muted-foreground", icon: Clock },
  PENDING: { label: "Waiting for review", tone: "text-muted-foreground", icon: Clock },
  APPROVED: { label: "Approved", tone: "text-primary", icon: Check },
  REJECTED: { label: "Rejected", tone: "text-destructive", icon: CircleX },
  CLARIFICATION: { label: "Question to answer", tone: "text-warning", icon: MessageCircleQuestion },
};

export const HISTORY_COPY: Record<DayDetail["history"][number]["kind"], string> = {
  APPROVED: "approved the day", REJECTED: "rejected the day", ASKED: "asked a question", CORRECTED: "corrected the times",
  REPLIED: "replied", CORRECTION_REQUESTED: "asked for a correction",
};
