import type { Keyword } from "../../adapter/types";
import { ManaFontIcon } from "./ManaFontIcon";
import { keywordIcon, keywordQualifier, keywordVariant, QUALIFIER_PATHS } from "./keywordIcons";

/** Decorative: the enclosing marker/detail row supplies the accessible name. */
export function KeywordIcon({ keyword }: { keyword: Keyword }) {
  const spec = keywordIcon(keyword);
  const qualifier = keywordQualifier(keyword);
  const markPath = qualifier.path ?? (spec.mark === "♛" ? QUALIFIER_PATHS.Planeswalker : undefined);
  const markText = qualifier.text ?? (spec.mark === "♛" ? undefined : spec.mark);
  return (
    <span aria-hidden="true" data-keyword-icon={keywordVariant(keyword)} className="relative inline-flex h-full w-full items-center justify-center">
      {spec.font ? (
        <ManaFontIcon iconClass={spec.font} fallbackText="" className="text-[1em]" />
      ) : (
        <svg viewBox="0 0 24 24" className="h-full w-full" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d={spec.path} />
        </svg>
      )}
      {(markPath || markText) && (
        <span className="absolute -bottom-[0.18em] -right-[0.25em] flex h-[0.85em] min-w-[0.85em] items-center justify-center rounded-sm bg-slate-950 text-white ring-1 ring-white/50" style={{ fontSize: "0.65em" }}>
          {markPath ? (
            <svg viewBox="0 0 24 24" className="h-full w-full" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d={markPath} /></svg>
          ) : <span className="font-bold leading-none">{markText}</span>}
        </span>
      )}
    </span>
  );
}
