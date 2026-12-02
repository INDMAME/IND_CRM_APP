import { useEffect, type RefObject } from "react";

// Watches the scrollable FloatingList panel and its inner content.
export function useFloatingPagination(
  panelRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  loadMore: () => void,
) {
  useEffect(() => {
    const content = contentRef.current;
    const panel = panelRef.current;
    if (!enabled || !content || !panel) return;

    let frame = 0;
    const scheduleCheck = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (!panel.isConnected || panel.clientHeight === 0) return;

        const fits = panel.scrollHeight <= panel.clientHeight + 1;
        const atEnd = panel.scrollTop + panel.clientHeight >= panel.scrollHeight - 8;
        if (fits || atEnd) loadMore();
      });
    };

    const observer = new ResizeObserver(scheduleCheck);
    observer.observe(panel);
    observer.observe(content);
    panel.addEventListener("scroll", scheduleCheck, { passive: true });
    scheduleCheck();

    return () => {
      observer.disconnect();
      panel.removeEventListener("scroll", scheduleCheck);
      cancelAnimationFrame(frame);
    };
  }, [panelRef, contentRef, enabled, loadMore]);
}
