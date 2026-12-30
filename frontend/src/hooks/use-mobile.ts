import { useMediaQuery } from "@/lib/use-media-query";

/** Below the width where the sidebar fits beside the page. */
export const useIsMobile = () => useMediaQuery("(max-width: 767px)");
