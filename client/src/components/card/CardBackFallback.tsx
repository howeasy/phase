import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";

import { useCardBackImage } from "../../hooks/useCardImage.ts";
import { DecodedCardImage } from "./DecodedCardImage.tsx";

interface CardBackFallbackProps {
  className?: string;
  style?: CSSProperties;
}

/** A fixed public card back. Its API deliberately cannot carry face identity. */
export function CardBackFallback({ className = "", style }: CardBackFallbackProps) {
  const { t } = useTranslation("game");
  const { src, isLoading, advanceFailedSource } = useCardBackImage();
  const label = t("hand.cardBack");

  const pattern = (
    <div
      aria-hidden="true"
      className="h-full w-full overflow-hidden bg-[#17191d] p-[6%]"
    >
      <div className="h-full w-full rounded-[8%] border border-slate-500/40 bg-[radial-gradient(circle_at_center,#344055_0%,#1e293b_38%,#080b12_75%)] shadow-[inset_0_0_0_2px_rgba(255,255,255,0.04)]" />
    </div>
  );

  return (
    <div
      role={src ? undefined : "img"}
      aria-label={src ? undefined : label}
      data-card-image-fallback={!src && !isLoading ? "" : undefined}
      data-card-image-pending={!src && isLoading ? "" : undefined}
      className={`relative aspect-[488/680] overflow-hidden ${className}`}
      style={style}
    >
      {src ? (
        <DecodedCardImage
          src={src}
          alt={label}
          draggable={false}
          style={{ width: "100%", height: "100%", objectFit: "cover" }}
          fallback={pattern}
          onFailure={() => advanceFailedSource?.(src)}
        />
      ) : pattern}
    </div>
  );
}
