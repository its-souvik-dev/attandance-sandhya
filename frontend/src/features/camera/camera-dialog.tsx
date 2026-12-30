"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "radix-ui";
import { CameraOff, LoaderCircle, X } from "lucide-react";
import { motion } from "motion/react";
import { EVENT_COPY, type EventType } from "@/features/attendance/day";
import { cn } from "@/lib/cn";
import { formatTime } from "@/lib/time";
import { ApiError } from "@/services/api/client";
import { captureFrame } from "./compress";
import { PROBLEM_COPY, problemFrom, type CameraProblem } from "./problems";

export type CapturedPhoto = { blob: Blob; url: string };

type Props = {
  event: EventType | null;
  now: number;
  onClose: () => void;
  /** Resolves only once the server has recorded the event. Rejects if it did not. */
  onSubmit: (event: EventType, photo: CapturedPhoto) => Promise<void>;
};

export function CameraDialog({ event, now, onClose, onSubmit }: Props) {
  const [sending, setSending] = useState(false);
  return (
    <Dialog.Root open={event !== null} onOpenChange={(open) => !open && !sending && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-[#0b120e]/70" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-[#101a15] text-white sm:inset-auto sm:top-1/2 sm:left-1/2 sm:h-[min(46rem,94dvh)] sm:w-[min(30rem,94vw)] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-2xl"
        >
          {event && <CameraSession event={event} now={now} sending={sending} setSending={setSending} onSubmit={onSubmit} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type SessionProps = Omit<Props, "event" | "onClose"> & {
  event: EventType;
  sending: boolean;
  setSending: (sending: boolean) => void;
};

function CameraSession({ event, now, sending, setSending, onSubmit }: SessionProps) {
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [live, setLive] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  const [photo, setPhoto] = useState<CapturedPhoto | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const stop = useCallback(() => {
    stream.current?.getTracks().forEach((track) => track.stop());
    stream.current = null;
  }, []);

  useEffect(() => {
    let cancelled = false;
    const interrupt = () => {
      if (!stream.current) return;
      stop();
      setLive(false);
      setProblem("interrupted");
    };
    const onVisibility = () => document.hidden && interrupt();

    async function start() {
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 960 } },
        });
        if (cancelled) return media.getTracks().forEach((track) => track.stop());
        stream.current = media;
        media.getVideoTracks()[0]?.addEventListener("ended", interrupt);
        if (video.current) {
          video.current.srcObject = media;
          await video.current.play();
        }
        if (!cancelled) setLive(true);
      } catch (error) {
        if (cancelled) return;
        stop();
        setProblem(problemFrom(error));
      }
    }
    void start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      stop();
    };
  }, [attempt, stop]);

  const restart = () => {
    if (photo) URL.revokeObjectURL(photo.url);
    setPhoto(null);
    setFailure(null);
    setProblem(null);
    setLive(false);
    setAttempt((n) => n + 1);
  };

  const capture = async () => {
    if (!video.current || !live) return;
    setLive(false);
    setPreparing(true);
    try {
      const making = captureFrame(video.current);
      // The picture is taken by now, so losing the camera while it is made smaller no longer matters.
      stop();
      const blob = await making;
      setPhoto({ blob, url: URL.createObjectURL(blob) });
    } catch {
      setFailure("That photo could not be prepared. Take it again.");
    } finally {
      setPreparing(false);
    }
  };

  const submit = async () => {
    if (!photo || sending) return;
    setSending(true);
    setFailure(null);
    try {
      await onSubmit(event, photo);
    } catch (error) {
      setFailure(error instanceof ApiError && error.status >= 400 && error.status < 500 ? error.message : "Not recorded yet. Your photo is still here, so check your connection and send it again.");
    } finally {
      setSending(false);
    }
  };

  const copy = EVENT_COPY[event];
  return (
    <>
      <header className="flex items-start justify-between p-5">
        <div>
          <Dialog.Title className="text-xl font-medium">{copy.action}</Dialog.Title>
          <p className="mt-0.5 text-white/75 tabular-nums">{formatTime(now)}</p>
        </div>
        <Dialog.Close disabled={sending} aria-label="Close camera" className="-m-2 grid size-11 place-items-center rounded-full hover:bg-white/10 disabled:opacity-40">
          <X className="size-5" />
        </Dialog.Close>
      </header>

      <div className="relative mx-5 min-h-0 flex-1 overflow-hidden rounded-xl bg-black">
        {problem ? (
          <div role="alert" className="grid h-full place-content-center justify-items-center gap-3 p-8 text-center">
            <CameraOff className="size-8 text-white/70" aria-hidden />
            <p className="text-lg font-medium">{PROBLEM_COPY[problem].title}</p>
            <p className="max-w-xs text-white/75">{PROBLEM_COPY[problem].help}</p>
          </div>
        ) : photo ? (
          <motion.img layoutId={`photo-${event}`} src={photo.url} alt="The photo you just took" className="size-full -scale-x-100 object-cover" />
        ) : (
          <>
            <video ref={video} playsInline muted aria-label="Live camera" className={cn("size-full -scale-x-100 object-cover transition-opacity", live ? "opacity-100" : "opacity-60")} />
            {!live && !failure && (
              <p className="absolute inset-0 grid place-content-center text-white/80">{preparing ? "Preparing your photo" : "Opening camera. Allow access if asked."}</p>
            )}
          </>
        )}
      </div>

      <footer className="grid min-h-40 content-center gap-3 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <p aria-live="polite" className={cn("text-center text-sm", failure ? "text-[#ffc9bd]" : "text-white/75")}>
          {failure ?? (sending ? "Recording your attendance" : photo ? "Is your face clear and well lit?" : problem ? "" : "Face the camera in good light")}
        </p>
        {photo ? (
          <div className="grid grid-cols-[auto_1fr] gap-3">
            <button type="button" onClick={restart} disabled={sending} className="min-h-14 rounded-xl border border-white/30 px-6 hover:bg-white/10 disabled:opacity-40">
              Retake
            </button>
            <button type="button" onClick={submit} disabled={sending} className="flex min-h-14 items-center justify-center gap-2 rounded-xl bg-brand text-lg font-medium text-foreground hover:bg-brand/80 disabled:opacity-80">
              {sending && <LoaderCircle className="size-5 animate-spin" aria-hidden />}
              {copy.action}
            </button>
          </div>
        ) : problem || failure ? (
          <button type="button" onClick={restart} className="min-h-14 rounded-xl bg-white font-medium text-foreground">Try again</button>
        ) : (
          <button type="button" onClick={capture} disabled={!live} aria-label="Take photo" className="mx-auto grid size-20 place-items-center rounded-full border-2 border-white transition-transform active:scale-95 disabled:opacity-40">
            <span className="size-16 rounded-full bg-white" />
          </button>
        )}
      </footer>
    </>
  );
}
