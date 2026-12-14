"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import type { Product } from "@/types";

/**
 * Average natural width/height across the live catalogue. Most uploads are
 * near-square, so this fallback keeps the pre-load frame close to the final
 * shape and avoids a wild layout jump when the real ratio is measured.
 */
const FALLBACK_RATIO = 1.0569;

function measureRatio(image: HTMLImageElement): number | null {
  if (!image.naturalWidth || !image.naturalHeight) return null;
  return Math.round((image.naturalWidth / image.naturalHeight) * 10000) / 10000;
}

/**
 * Widths that the default `/_next/image` optimizer already allows: 128, 256
 * and 384 come from Next's `images.imageSizes`, the rest from `deviceSizes`.
 * Keeping to these avoids reconfiguring the optimizer.
 */
const IMAGE_WIDTHS = [128, 256, 384, 640, 828, 1080, 1920] as const;

/**
 * `images.qualities` defaults to `[75]`, so `q=75` is the only value the
 * optimizer accepts without a next.config change.
 */
const IMAGE_QUALITY = 75;

/** Product cards are 2/3/4/5/6-up as the viewport grows (main is max-w-6xl). */
const CARD_SIZES =
  "(min-width: 1280px) 180px, (min-width: 1024px) 19vw, (min-width: 640px) 24vw, (min-width: 360px) 31vw, 48vw";

/** The product page's feature photo: 112px beside the facts, then 0.9fr of the grid. */
const FEATURE_SIZES = "(min-width: 1024px) 520px, (min-width: 640px) 45vw, 112px";

/**
 * Only local raster paths can go through the built-in optimizer. Protocol-
 * relative/absolute URLs would need `remotePatterns`, and SVG is served as-is
 * unless `dangerouslyAllowSVG` is enabled (it is not). A local pattern also
 * rejects search strings by default, so anything with `?`/`#` stays raw.
 */
function canOptimize(src: string): boolean {
  if (!src.startsWith("/") || src.startsWith("//")) return false;
  if (src.includes("?") || src.includes("#")) return false;
  return !/\.svg$/i.test(src);
}

function optimizedSrc(src: string, width: number): string {
  return `/_next/image?url=${encodeURIComponent(src)}&w=${width}&q=${IMAGE_QUALITY}`;
}

function optimizedSrcSet(src: string): string {
  return IMAGE_WIDTHS.map((width) => `${optimizedSrc(src, width)} ${width}w`).join(", ");
}

/**
 * Photo-first product art. No diagrams, no 3D, no greyscale.
 *
 * The default frame is a fixed 1:1 square: the photo is contained inside it
 * (never stretched, never cropped) on a calm surface background, so a portrait
 * upload cannot make one card taller than its neighbours. Pass `fit` when a
 * caller explicitly wants the photo to cover the frame instead.
 *
 * `natural` stays as the legacy opt-in for the photo's true aspect ratio.
 * `naturalOnMobile` is still accepted for API compatibility, but the fixed
 * frame is square at every breakpoint now.
 */
export function ProductImage({
  product,
  className,
  eager = false,
  blurBackdrop = false,
  natural = false,
  fit,
  sizes,
}: {
  product: Product;
  className?: string;
  eager?: boolean;
  blurBackdrop?: boolean;
  /** @deprecated the fixed frame is square at every breakpoint */
  naturalOnMobile?: boolean;
  /** legacy opt-in: keep the photo's natural aspect ratio instead of the square frame */
  natural?: boolean;
  /** how the photo fits the square frame; defaults to the product's saved crop or contain */
  fit?: "contain" | "cover";
  /** responsive layout width; defaults to the product-card grid */
  sizes?: string;
}) {
  const imageRef = useRef<HTMLImageElement>(null);
  const [measured, setMeasured] = useState<{ src: string; ratio: number } | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = product.imageUrl;
  const ratio = natural && measured?.src === src ? measured.ratio : FALLBACK_RATIO;
  const objectFit = fit ?? (product.isPlaceholder ? "contain" : (product.imageFit ?? "contain"));
  const raster = src ? canOptimize(src) : false;
  const imageSrc = src ? (raster ? optimizedSrc(src, 640) : src) : undefined;
  const imageSrcSet = src && raster ? optimizedSrcSet(src) : undefined;
  const blurSrc = src ? (raster ? optimizedSrc(src, 128) : src) : undefined;
  const resolvedSizes = sizes ?? (blurBackdrop ? FEATURE_SIZES : CARD_SIZES);

  const readRatio = (image: HTMLImageElement) => {
    if (!natural) return;
    const next = measureRatio(image);
    if (next) setMeasured({ src: src ?? image.currentSrc, ratio: next });
  };

  // A cached image can already be complete before React attaches onLoad.
  useEffect(() => {
    if (!natural || !src) return;
    const image = imageRef.current;
    if (!image?.complete) return;
    const next = measureRatio(image);
    if (next) setMeasured({ src, ratio: next });
  }, [natural, src]);

  return (
    <div
      className={cn(
        "relative overflow-hidden bg-surface2",
        natural ? "w-full" : "aspect-square rounded-xl",
        className,
      )}
      style={natural ? { aspectRatio: String(ratio) } : undefined}
    >
      {src && failedSrc !== src ? (
        <>
          {blurBackdrop ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={blurSrc}
              alt=""
              aria-hidden="true"
              loading="lazy"
              decoding="async"
              fetchPriority="low"
              className="absolute inset-0 h-full w-full scale-110 object-cover opacity-25 blur-2xl"
            />
          ) : null}
          {/* Keep `src` after `srcSet`/`sizes`: on client updates Safari starts
              fetching `src` immediately if it comes first, causing a duplicate. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            ref={natural ? imageRef : undefined}
            srcSet={imageSrcSet}
            sizes={imageSrcSet ? resolvedSizes : undefined}
            src={imageSrc}
            alt={product.name}
            loading={eager ? "eager" : "lazy"}
            decoding="async"
            fetchPriority={eager ? "high" : "auto"}
            onLoad={natural ? (event) => readRatio(event.currentTarget) : undefined}
            onError={() => setFailedSrc(src ?? "")}
            className={cn(
              "w-full",
              natural ? "absolute inset-0 h-full object-contain" : "absolute inset-0 z-10 h-full",
            )}
            style={{
              objectFit: natural ? (fit ?? "contain") : objectFit,
              objectPosition: product.imagePosition || "center",
            }}
          />
        </>
      ) : (
        <div
          role="img"
          aria-label={product.name}
          className="grid h-full w-full place-items-center bg-accent/10"
        >
          <span
            aria-hidden="true"
            className="font-display text-[clamp(1.75rem,10vw,3.5rem)] font-bold leading-none text-accent/60"
          >
            {product.name.trim().charAt(0).toUpperCase() || "?"}
          </span>
        </div>
      )}
    </div>
  );
}
