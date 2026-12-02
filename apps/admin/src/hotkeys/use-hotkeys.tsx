import { createContext, type ReactNode, use, useEffect, useRef, useState } from "react";

import { createSequenceTracker, isTypingTarget, matchesKey } from "./hotkeys";

export type HotkeyMap = Record<string, (event: KeyboardEvent) => void>;
type MapRef = { current: HotkeyMap };

const HotkeysContext = createContext<Set<MapRef> | null>(null);

/**
 * One window listener for the whole app. Components register their bindings
 * with useHotkeys(); this dispatcher resolves them together, so a global
 * sequence ("g s") always beats a page's single key ("s"), and the most
 * recently mounted screen wins a clash between single keys.
 */
export function HotkeysProvider({ children }: { children: ReactNode }) {
  const [registry] = useState(() => new Set<MapRef>());

  useEffect(() => {
    const track = createSequenceTracker();

    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat) return;
      const maps = [...registry].reverse().map((ref) => ref.current);
      const typing = isTypingTarget(event.target);
      const plain = !typing && !event.ctrlKey && !event.metaKey && !event.altKey;

      if (plain) {
        const sequences = maps.flatMap((map) => Object.keys(map).filter((b) => b.includes(" ")));
        if (sequences.length > 0) {
          const done = track(event.key, sequences);
          if (done) {
            event.preventDefault();
            maps.find((map) => done in map)?.[done]?.(event);
            return;
          }
        }
      }

      for (const map of maps) {
        for (const [binding, handler] of Object.entries(map)) {
          if (binding.includes(" ")) continue;
          if (typing && !binding.startsWith("mod+") && binding !== "Escape") continue;
          if (matchesKey(event, binding)) {
            event.preventDefault();
            handler(event);
            return;
          }
        }
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [registry]);

  return <HotkeysContext value={registry}>{children}</HotkeysContext>;
}

/**
 * Binds shortcuts while the component is mounted. Keys are single bindings
 * ("mod+k", "?", "j") or two-key sequences ("g l"). Handlers are read from a
 * ref, so passing a new object each render is fine. Pass `enabled = false`
 * to suspend them (e.g. while a dialog is open).
 */
export function useHotkeys(map: HotkeyMap, enabled = true): void {
  const registry = use(HotkeysContext);
  if (!registry) throw new Error("useHotkeys() must be used inside <HotkeysProvider>.");
  const ref = useRef<HotkeyMap>(map);

  useEffect(() => {
    ref.current = enabled ? map : {};
  });

  useEffect(() => {
    registry.add(ref);
    return () => {
      registry.delete(ref);
    };
  }, [registry]);
}
