import type { ImgHTMLAttributes, ReactNode } from "react";
import { useEffect, useRef } from "react";

import type { CardPrinting, GameObject, TokenImageRef } from "../../adapter/types.ts";
import { useCardImage } from "../../hooks/useCardImage.ts";
import { objectImageProps } from "../../services/cardImageLookup.ts";
import type { TokenSearchFilters } from "../../services/scryfall.ts";
import { getCardImageSrcSetProps } from "../card/cardImageSrcSet.ts";
import { DecodedCardImage } from "../card/DecodedCardImage.tsx";

export interface AnimationImageSnapshot {
  objectId: number;
  cardName: string;
  faceIndex: number;
  oracleId?: string;
  faceName?: string;
  isToken: boolean;
  tokenFilters?: TokenSearchFilters;
  tokenImageRef?: TokenImageRef | null;
  /** Captured visible carrier value; the viewer preference stays live in the facade. */
  ownerPrinting?: CardPrinting | null;
}

export function visibleAnimationImageSnapshot(
  object: GameObject | undefined,
): AnimationImageSnapshot | null {
  if (object?.display_visible_to_viewer !== true) return null;

  const {
    cardName,
    faceIndex,
    oracleId,
    faceName,
    isToken,
    tokenFilters,
    tokenImageRef,
    ownerPrinting,
  } = objectImageProps(object);
  return {
    objectId: object.id,
    cardName,
    faceIndex,
    oracleId,
    faceName,
    isToken,
    tokenFilters,
    tokenImageRef,
    ownerPrinting,
  };
}

type AnimationImageAttributes = Omit<
  ImgHTMLAttributes<HTMLImageElement>,
  "alt" | "onError" | "onLoad" | "src" | "srcSet"
>;

interface ResolvedAnimationImageProps extends AnimationImageAttributes {
  snapshot: AnimationImageSnapshot;
  size: "small" | "normal" | "art_crop";
  alt: string;
  fallback: ReactNode;
  /** Public card back while a flight's front is still fetching/decoding. */
  loadingFallback?: ReactNode;
  /** Explicit landing width for a hidden WebGL loader's responsive image. */
  displayWidth?: number;
  onReady?: (image: HTMLImageElement, capturedSrc: string) => void;
  onExhausted?: () => void;
}

export function ResolvedAnimationImage({
  snapshot,
  size,
  alt,
  fallback,
  loadingFallback = fallback,
  onReady,
  onExhausted,
  displayWidth,
  ...imageAttributes
}: ResolvedAnimationImageProps) {
  const { src, isLoading, advanceFailedSource, rungs } = useCardImage(snapshot.cardName, {
    size,
    faceIndex: snapshot.faceIndex,
    isToken: snapshot.isToken,
    tokenFilters: snapshot.tokenFilters,
    tokenImageRef: snapshot.tokenImageRef,
    oracleId: snapshot.oracleId,
    faceName: snapshot.faceName,
    ownerPrinting: snapshot.ownerPrinting,
  });
  const settledRef = useRef(false);

  useEffect(() => {
    if (isLoading || src || settledRef.current) return;
    settledRef.current = true;
    onExhausted?.();
  }, [isLoading, onExhausted, src]);

  if (!src) return isLoading ? loadingFallback : fallback;

  const capturedSrc = src;
  return (
    <DecodedCardImage
      {...(!onReady || displayWidth !== undefined ? getCardImageSrcSetProps(src, rungs) : undefined)}
      {...(displayWidth !== undefined ? { sizes: `${displayWidth}px`, loading: "eager" as const } : undefined)}
      {...imageAttributes}
      src={capturedSrc}
      alt={alt}
      fallback={loadingFallback}
      onReady={(image) => {
        if (settledRef.current) return;
        settledRef.current = true;
        onReady?.(image, capturedSrc);
      }}
      onFailure={() => advanceFailedSource?.(capturedSrc)}
    />
  );
}
