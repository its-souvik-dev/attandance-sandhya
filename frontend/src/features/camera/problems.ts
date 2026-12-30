export type CameraProblem = "denied" | "missing" | "busy" | "unsupported" | "interrupted";

export const PROBLEM_COPY: Record<CameraProblem, { title: string; help: string }> = {
  denied: {
    title: "Camera access is blocked",
    help: "Open the site settings from your browser's address bar, allow the camera, then try again.",
  },
  missing: { title: "No camera found", help: "Connect a camera, or open this page on your phone." },
  busy: { title: "The camera is in use", help: "Close any other app or tab using the camera, then try again." },
  unsupported: {
    title: "This browser can't open the camera",
    help: "Use a current version of Chrome, Safari, Edge or Firefox over a secure (https) address.",
  },
  interrupted: { title: "The camera stopped", help: "A call, a locked screen or another app interrupted it." },
};

export function problemFrom(error: unknown): CameraProblem {
  switch (error instanceof Error || error instanceof DOMException ? error.name : "") {
    case "NotAllowedError":
    case "SecurityError":
      return "denied";
    case "NotFoundError":
    case "OverconstrainedError":
      return "missing";
    case "TypeError":
      return "unsupported";
    default:
      return "busy";
  }
}
