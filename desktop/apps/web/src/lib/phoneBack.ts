import type { AnyRouter, RouterHistory } from "@tanstack/react-router";

import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "../components/chat/composerFocusRedirect";
import { isAppModalPage } from "../components/sidebar/mainAppLocation";
import { resolveThreadRouteTarget } from "../threadRoutes";

export interface PhoneBackSidebar {
  readonly isMobile: () => boolean;
  readonly isOpen: () => boolean;
  readonly setOpen: (open: boolean) => void;
}

/** The Android app's web view, or the installed web app. A browser tab keeps its own back. */
export function hasSystemBack(view: Window = window): boolean {
  return (
    /\bAndroid\b.*;\s*wv\)/.test(view.navigator.userAgent) ||
    (view.matchMedia("(display-mode: standalone)").matches &&
      view.matchMedia("(pointer: coarse)").matches)
  );
}

/** `pageIsLayer`: Settings and Usage are dialogs themselves, and leave through history. */
function closeFloatingLayer(pageIsLayer: boolean): boolean {
  const layers = [
    ...document.querySelectorAll<HTMLElement>(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR),
  ].filter((layer) => !layer.matches('[data-slot="sidebar"]') && layer.checkVisibility());
  if (pageIsLayer) layers.shift();
  const top = layers.at(-1);
  if (!top) return false;
  const target = top.contains(document.activeElement) ? document.activeElement! : top;
  target.dispatchEvent(
    new KeyboardEvent("keydown", {
      key: "Escape",
      code: "Escape",
      bubbles: true,
      cancelable: true,
    }),
  );
  return true;
}

/**
 * The system back gesture walks the page's history, where the entry before a chat is whichever
 * chat was open earlier. In a chat it closes what is open or shows the chat list instead, so it
 * never swaps the chat. Pages such as Settings still go back to the chat they were opened from.
 */
export function registerPhoneBack(
  router: Pick<AnyRouter, "state"> & { readonly history: RouterHistory },
  sidebar: PhoneBackSidebar,
): () => void {
  const inChat = () => resolveThreadRouteTarget(router.state.matches.at(-1)?.params ?? {}) !== null;
  const unblock = router.history.block({
    enableBeforeUnload: false,
    blockerFn: ({ action }) => {
      if (action !== "BACK" || !sidebar.isMobile()) return false;
      if (closeFloatingLayer(isAppModalPage(router.state.location.pathname))) return true;
      if (sidebar.isOpen()) {
        sidebar.setOpen(false);
        return true;
      }
      if (!inChat()) return false;
      sidebar.setOpen(true);
      return true;
    },
  });
  // With nothing behind the first page the gesture never reaches it and leaves the workspace.
  // Browsers skip entries added without a tap, so this waits for one.
  const addFloor = () => {
    if (sidebar.isMobile() && router.state.location.state.__TSR_index === 0 && inChat())
      router.history.push(router.state.location.href);
  };
  window.addEventListener("pointerup", addFloor, true);
  return () => {
    unblock();
    window.removeEventListener("pointerup", addFloor, true);
  };
}
