import { useLayoutEffect } from "react";

/** The attributes the page finds cards and the dock by. */
const NAMES = ["object-id", "command-dock", "testid"];

/**
 * While `hidden`, keeps what is drawn in `host` from answering as a second copy of those cards: a
 * dock drawn only to be measured must not catch animations, badges or clearances meant for the one on
 * screen. The attributes are set aside, not dropped, and come back when `hidden` ends.
 */
export function useHiddenIdentity(host: HTMLElement | null, hidden: boolean): void {
  useLayoutEffect(() => {
    if (!host || !hidden) return;
    const rename = (from: string, to: string) => {
      for (const name of NAMES) {
        for (const node of host.querySelectorAll(`[${from}${name}]`)) {
          node.setAttribute(`${to}${name}`, node.getAttribute(`${from}${name}`)!);
          node.removeAttribute(`${from}${name}`);
        }
      }
    };
    const hide = () => rename("data-", "data-held-");
    hide();
    // React draws new cards, and rewrites an id, while the copy stays hidden.
    const changes = new MutationObserver(hide);
    changes.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: NAMES.map((name) => `data-${name}`) });
    return () => {
      changes.disconnect();
      rename("data-held-", "data-");
    };
  }, [host, hidden]);
}
