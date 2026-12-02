import { useCallback, useLayoutEffect, useRef, useState, type ImgHTMLAttributes, type ReactNode } from "react";

/** Real fetch/decode latency is independent of animation pace. */
export const CARD_IMAGE_REVEAL_MAX_MS = 5_000;

interface Decode {
  key: string;
  ready: boolean;
  promise: Promise<boolean>;
}
const decodes = new WeakMap<HTMLImageElement, Decode>();
const imageKey = (image: HTMLImageElement) =>
  JSON.stringify([image.src, image.srcset, image.sizes, image.currentSrc]);

/** Decode the actual DOM element's selected rung, not a preloader's URL. A
 * responsive/pack source change invalidates even an in-progress decode. */
export function decodeCardImage(image: HTMLImageElement): Promise<boolean> {
  const key = imageKey(image);
  const previous = decodes.get(image);
  if (previous?.key === key) return previous.promise;
  const entry: Decode = { key, ready: false, promise: Promise.resolve(false) };
  entry.promise = (typeof image.decode === "function" ? image.decode() : Promise.resolve()).then(
    () => {
      entry.ready = imageKey(image) === key;
      return entry.ready;
    },
    () => false,
  );
  decodes.set(image, entry);
  return entry.promise;
}

/** `complete` alone also accepts broken images and precedes decode. Polling
 * starts one decode per selected source, including already-cached images. */
export function cardImageDecoded(image: HTMLImageElement): boolean {
  if (!image.complete || image.naturalWidth === 0 || image.closest("[data-card-image-pending]")) return false;
  const entry = decodes.get(image);
  if (entry?.key === imageKey(image)) return entry.ready;
  void decodeCardImage(image);
  return false;
}

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "onLoad" | "onError"> & {
  fallback: ReactNode;
  onReady?: (image: HTMLImageElement) => void;
  onFailure?: () => void;
};

/** Keep a real, sized card under an undecoded image. Even a failed or stalled
 * request can never expose an empty surface when a flight's bounded hold ends. */
export function DecodedCardImage(props: Props) {
  return <DecodedImage key={JSON.stringify([props.src, props.srcSet, props.sizes])} {...props} />;
}

function DecodedImage({ fallback, onReady, onFailure, style, ...attributes }: Props) {
  const ref = useRef<HTMLImageElement>(null);
  const live = useRef(true);
  const started = useRef<string | null>(null);
  const [ready, setReady] = useState(false);
  const callbacks = useRef({ onReady, onFailure });
  callbacks.current = { onReady, onFailure };
  const load = useCallback((image: HTMLImageElement) => {
    const key = imageKey(image);
    if (started.current === key) return;
    started.current = key;
    setReady(false);
    void decodeCardImage(image).then((decoded) => {
      if (!live.current || imageKey(image) !== key) return;
      if (!decoded) {
        callbacks.current.onFailure?.();
        return;
      }
      setReady(true);
      callbacks.current.onReady?.(image);
    });
  }, []);
  useLayoutEffect(() => {
    live.current = true;
    const image = ref.current;
    if (image?.complete && image.naturalWidth > 0) load(image);
    return () => { live.current = false; };
  }, [load]);

  return (
    <span style={{ display: "contents" }} data-card-image-pending={!ready ? "" : undefined}>
      <img
        {...attributes}
        ref={ref}
        style={{ ...style, opacity: ready ? style?.opacity : 0 }}
        onLoad={(event) => load(event.currentTarget)}
        onError={() => {
          setReady(false);
          callbacks.current.onFailure?.();
        }}
      />
      {!ready && (
        <span aria-hidden="true" style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
          {fallback}
        </span>
      )}
    </span>
  );
}
