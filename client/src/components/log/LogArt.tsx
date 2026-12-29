import { useInView } from "framer-motion";
import { useRef } from "react";

import type { TokenImageRef } from "../../adapter/types.ts";
import { useCardImage } from "../../hooks/useCardImage.ts";

const ART_BOX = "mt-0.5 block h-9 w-11 shrink-0 rounded-md object-cover [@container_game-log_(height<260px)]:mt-0 [@container_game-log_(height<260px)]:h-6 [@container_game-log_(height<260px)]:w-8";

function LogArtImage({ name, token }: { name: string; token?: TokenImageRef | null }) {
  // A token's art comes from the reference the engine logged, never from a card of the same name.
  const { src, isLoading, advanceFailedSource } = useCardImage(name, {
    size: token ? "normal" : "art_crop",
    isToken: !!token,
    tokenImageRef: token,
  });
  // Without a picture the box stays, so the text doesn't shift when the row scrolls into view.
  if (!isLoading && !src) return <span aria-hidden data-log-art="" className={ART_BOX} />;

  return (
    <img
      data-log-art=""
      src={isLoading ? undefined : src ?? undefined}
      alt=""
      draggable={false}
      onError={() => { if (src) advanceFailedSource?.(src); }}
      className={ART_BOX}
    />
  );
}

export function LogArt({ name, token }: { name: string; token?: TokenImageRef | null }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true });
  return (
    <span ref={ref} aria-hidden={inView ? undefined : true} data-log-art={inView ? undefined : ""} className={inView ? "contents" : ART_BOX}>
      {inView && <LogArtImage name={name} token={token} />}
    </span>
  );
}
