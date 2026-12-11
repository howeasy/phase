import type { ReactNode, RefObject } from "react";
import { useTranslation } from "react-i18next";

import { PopoverMenu, popoverMenuItemClass } from "../menu/PopoverMenu.tsx";

export interface CornerActionOffer {
  id: string | number;
  label: ReactNode;
  select: () => void;
}

export function CornerActionMore({ offers, panel, disabled, className }: {
  offers: readonly CornerActionOffer[];
  panel: RefObject<HTMLDivElement | null>;
  disabled: boolean;
  className: string;
}) {
  const { t } = useTranslation("game");
  const label = t("actionButton.more", { count: offers.length });
  return (
    <PopoverMenu
      ariaLabel={label}
      aboveAnchor={panel}
      returnFocus={() => panel.current?.querySelector<HTMLButtonElement>(".corner-action-primary")?.focus()}
      arrowNavigation
      ownsActivationKeys
      dismissed={disabled}
      menuWidthPx={270}
      renderTrigger={({ ref, open, toggle }) => (
        <button
          ref={ref}
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          disabled={disabled}
          className={className}
          onClick={toggle}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") event.stopPropagation();
          }}
        >
          {label}
        </button>
      )}
    >
      {(close) => offers.map(({ id, label, select }) => (
        <button
          key={id}
          type="button"
          role="menuitem"
          disabled={disabled}
          className={`${popoverMenuItemClass} shrink-0 wrap-anywhere [@media(pointer:coarse)]:min-h-11`}
          onClick={() => {
            close();
            select();
          }}
        >
          <span>{label}</span>
        </button>
      ))}
    </PopoverMenu>
  );
}
