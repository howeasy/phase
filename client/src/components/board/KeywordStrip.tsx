import { memo } from "react";
import { useTranslation } from "react-i18next";

import type { Keyword } from "../../adapter/types";
import { getKeywordDisplayText, getGrantedKeywordFlags, keywordIdentity } from "../../viewmodel/keywordProps";
import { KeywordMarker } from "./KeywordMarker";
import { MarkerDetails } from "./MarkerDetails";

interface KeywordStripProps {
  /** Engine-ordered, viewer-safe battlefield badges. No client rules filter. */
  keywords: Keyword[];
  baseKeywords: Keyword[];
  /** Exact serialized keyword identity → source display name. */
  sourceByKeyword?: Map<string, string>;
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
    source: granted[index] ? sourceByKeyword?.get(keywordIdentity(keyword)) : undefined,
  }));
  // Design A's three-cell budget includes overflow: 2 glyphs + N, or 3 glyphs.
  const shown = items.length > 3 ? items.slice(0, 2) : items;
  const hidden = items.length - shown.length;
  const cells = shown.length + (hidden > 0 ? 1 : 0);
  return (
    <MarkerDetails
      label={t("markers.keywords")}
      className="absolute left-0 top-[17%] z-30 grid -translate-x-[15%] justify-items-center gap-[2px]"
      style={{
        fontSize: badgeSize,
        width: "1em",
        height: `min(calc(${cells}em + ${(cells - 1) * 2}px), 76%)`,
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
        <span key={index} className="block aspect-square h-full max-w-full" aria-label={item.text}>
          <KeywordMarker keyword={item.keyword} granted={item.granted} />
        </span>
      ))}
      {hidden > 0 && <span className="flex aspect-square h-full max-w-full items-center justify-center rounded-full border border-slate-300 bg-slate-950 font-bold leading-none text-amber-200" style={{ fontSize: "clamp(9px, 0.6em, calc(14px * var(--screen-scale)))" }}>+{hidden}</span>}
    </MarkerDetails>
  );
});
