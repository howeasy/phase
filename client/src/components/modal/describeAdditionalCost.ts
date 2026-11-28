import type { TFunction } from "i18next";

import type { SerializedAbilityCost } from "../../adapter/types.ts";

/**
 * CR 601.2f-h: Compact display copy for the non-mana portion of an
 * alternative cost (Solitude's Evoke "Exile a white card from your hand",
 * Sabin's Blitz "Discard a card", Tenacious Underdog's Blitz "Pay 2 life",
 * Detective's Phoenix's Bestow "Collect evidence 6"). Mirrors the engine's
 * typed `AbilityCost` taxonomy 1:1 by the discriminant `type` field and shows
 * the amounts the engine provides — the FE does not interpret game state, it
 * just renders the engine-provided variant. The `ReturnToHand` branch also
 * reads the engine's own filter type (creature vs. anything else) to pick the
 * matching copy; it evaluates no game state.
 */
export function describeAdditionalCost(
  cost: SerializedAbilityCost,
  t: TFunction<"game">,
): string {
  switch (cost.type) {
    case "Exile":
      return t("alternativeCost.additionalExile");
    case "Sacrifice":
      return t("alternativeCost.additionalSacrifice");
    case "PayLife": {
      const amount = fixedAmount(cost.amount);
      return amount === null
        ? t("alternativeCost.additionalPayLife")
        : t("alternativeCost.additionalPayLifeAmount", { amount });
    }
    case "Discard":
      return t("alternativeCost.additionalDiscard");
    case "TapCreatures":
      return t("alternativeCost.additionalTapCreatures");
    case "ReturnToHand": {
      const count = cost.count;
      // CR 601.2h: only a creature-filtered return earns the creature wording.
      // Another engine cost (Daze's "return an Island you control") keeps the
      // generic label instead of claiming a creature.
      return typeof count === "number" && isCreatureFilter(cost.filter)
        ? t("alternativeCost.additionalReturnToHand", { count })
        : t("alternativeCost.additionalGeneric", { type: cost.type });
    }
    case "CollectEvidence":
      return typeof cost.amount === "number"
        ? t("alternativeCost.additionalCollectEvidence", { amount: cost.amount })
        : t("alternativeCost.additionalGeneric", { type: cost.type });
    default:
      return t("alternativeCost.additionalGeneric", { type: cost.type });
  }
}

/**
 * Whether the engine's cost filter is a `Typed` filter naming creatures —
 * `type_filters` contains the bare `Creature` `TypeFilter` (CR 205.2a). This
 * reads only the engine-provided filter field; it derives no game state. Any
 * other shape (a subtype such as Daze's Island, a `Non`, or an `Or` of
 * grants) is not treated as creature-specific.
 */
function isCreatureFilter(filter: unknown): boolean {
  if (typeof filter !== "object" || filter === null) return false;
  const typed = filter as { type?: unknown; type_filters?: unknown };
  return (
    typed.type === "Typed"
    && Array.isArray(typed.type_filters)
    && typed.type_filters.includes("Creature")
  );
}

/** The engine-provided number of a `QuantityExpr` the engine sent as `Fixed`. */
function fixedAmount(amount: unknown): number | null {
  if (
    typeof amount === "object"
    && amount !== null
    && (amount as { type?: unknown }).type === "Fixed"
    && typeof (amount as { value?: unknown }).value === "number"
  ) {
    return (amount as { value: number }).value;
  }
  return null;
}
