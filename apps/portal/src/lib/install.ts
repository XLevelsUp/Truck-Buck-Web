import { useSyncExternalStore } from "react";

/** Chrome's install prompt, which only the page can show again. Not in TypeScript's DOM types. */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<unknown>;
}

let waiting: InstallPromptEvent | null = null;
const listeners = new Set<() => void>();
const set = (next: InstallPromptEvent | null) => {
  waiting = next;
  listeners.forEach((l) => l());
};

/** Called once at start: the browser offers the prompt before any page asks for it. */
export function watchInstall() {
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    set(event as InstallPromptEvent);
  });
  window.addEventListener("appinstalled", () => set(null));
}

/** Shows the browser's install prompt, or null when the browser has none to show. */
export function useInstall(): (() => void) | null {
  const event = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => waiting,
  );
  if (!event) return null;
  return () => {
    // A prompt can be used once; the browser sends a new event if they say no.
    set(null);
    void event.prompt();
  };
}

export const isInstalled = () =>
  typeof window.matchMedia === "function" &&
  window.matchMedia("(display-mode: standalone)").matches;

export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent);
