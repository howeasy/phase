import { memo } from "react";
import { useTranslation } from "react-i18next";

import type { Keyword } from "../../adapter/types";
import { lookupKeywordSource } from "../../viewmodel/attribution";
import { getKeywordDisplayText, getGrantedKeywordFlags } from "../../viewmodel/keywordProps";
import { KeywordMarker } from "./KeywordMarker";
import { MarkerDetails } from "./MarkerDetails";
import { KEYWORD_STRIP_GEOMETRY } from "./tapGeometry.ts";

interface KeywordStripProps {
  /** Engine-ordered, viewer-safe battlefield badges. No client rules filter. */
  keywords: Keyword[];
  baseKeywords: Keyword[];
  /**
   * Granting source's display name per keyword (see `lookupKeywordSource`), built
   * by `buildGrantedKeywordSources` from
   * `state.attribution`. Absent for legacy state or an empty side-table: the
   * granted/printed distinction then stands without a source line.
   */
  sourceByKeyword?: Map<string, string>;
  /**
   * Marker edge length as a CSS length. The column applies it as its own
   * `font-size`, so every inner dimension is an `em` multiple and the markers
   * scale with the host card. The parent picks it from the card's width var.
   */
  badgeSize: string;
}

export const KeywordStrip = memo(function KeywordStrip({
  keywords, baseKeywords, sourceByKeyword, badgeSize,
}: KeywordStripProps) {
  const { t } = useTranslation("game");
  if (keywords.length === 0) return null;
  const granted = getGrantedKeywordFlags(keywords, baseKeywords);
  const items = keywords.map((keyword, index) => ({
    keyword,
    text: getKeywordDisplayText(keyword),
    granted: granted[index],
    source: granted[index] ? lookupKeywordSource(sourceByKeyword, keyword, keywords) : undefined,
  }));
  // Design A's three-cell budget includes overflow: 2 glyphs + N, or 3 glyphs.
  const { top, leftOverlap, gapPx, maxCells, maxHeight } = KEYWORD_STRIP_GEOMETRY;
  const shown = items.length > maxCells ? items.slice(0, maxCells - 1) : items;
  const hidden = items.length - shown.length;
  const cells = shown.length + (hidden > 0 ? 1 : 0);
  return (
    <MarkerDetails
      kind="keywords"
      label={t("markers.keywords")}
      className="absolute left-0 z-30 grid justify-items-center"
      style={{
        fontSize: badgeSize,
        top: `${top * 100}%`,
        transform: `translateX(-${leftOverlap * 100}%)`,
        gap: `${gapPx}px`,
        width: "1em",
        height: `min(calc(${cells}em + ${(cells - 1) * gapPx}px), ${maxHeight * 100}%)`,
        gridTemplateRows: `repeat(${cells}, minmax(0, 1fr))`,
      }}
      details={
        <ul className="m-0 grid list-none gap-2 p-0">
          {items.map((item, index) => (
            <li key={index} className="flex min-w-0 items-center gap-3">
              <span className="h-6 w-6 shrink-0 text-base"><KeywordMarker keyword={item.keyword} granted={item.granted} /></span>
              <span className="min-w-0 break-words">
                <span className="block">{item.text}</span>
                <span className={item.granted ? "text-amber-300" : "text-slate-400"}>{t(item.granted ? "markers.granted" : "markers.printed")}</span>
                {item.source && <span className="block text-amber-200">{t("preview.fromSource", { source: item.source })}</span>}
              </span>
            </li>
          ))}
        </ul>
      }
    >
      {shown.map((item, index) => (
        <span key={index} role="img" className="block aspect-square h-full max-w-full" aria-label={item.text}>
          <KeywordMarker keyword={item.keyword} granted={item.granted} />
        </span>
      ))}
      {hidden > 0 && <span className="flex aspect-square h-full max-w-full items-center justify-center rounded-full border border-slate-300 bg-slate-950 font-bold leading-none text-amber-200" style={{ fontSize: "clamp(9px, 0.6em, calc(14px * var(--screen-scale, 1)))" }}>+{hidden}</span>}
    </MarkerDetails>
  );
});
