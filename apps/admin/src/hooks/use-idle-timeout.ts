import { useEffect, useRef } from "react";

const EVENTS = ["mousemove", "mousedown", "keydown", "wheel", "touchstart"] as const;

/**
 * Calls onWarn one minute before, and onTimeout after, `minutes` without
 * input in this tab. Shared BPO desktops must not stay signed in.
 */
export function useIdleTimeout(minutes: number, onTimeout: () => void, onWarn?: () => void): void {
  const timeoutRef = useRef(onTimeout);
  const warnRef = useRef(onWarn);
  useEffect(() => {
    timeoutRef.current = onTimeout;
    warnRef.current = onWarn;
  });

  useEffect(() => {
    if (!(minutes > 0)) return;
    const limit = minutes * 60_000;
    let last = Date.now();
    let warned = false;
    const touch = () => {
      last = Date.now();
      warned = false;
    };
    const timer = window.setInterval(() => {
      const idle = Date.now() - last;
      if (idle >= limit) {
        window.clearInterval(timer);
        timeoutRef.current();
      } else if (!warned && idle >= limit - 60_000) {
        warned = true;
        warnRef.current?.();
      }
    }, 5_000);
    for (const event of EVENTS) window.addEventListener(event, touch, { passive: true });
    return () => {
      window.clearInterval(timer);
      for (const event of EVENTS) window.removeEventListener(event, touch);
    };
  }, [minutes]);
}
