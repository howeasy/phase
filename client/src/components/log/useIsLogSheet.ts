import { useIsPhoneScreen } from "../../hooks/useIsPhoneScreen.ts";
import { useMediaQuery } from "../../hooks/useMediaQuery.ts";

/** The log is a sheet on a phone. A wide window keeps the side panel however
 *  short it is: it takes no height from the board there. */
export function useIsLogSheet(): boolean {
  const phone = useIsPhoneScreen();
  const stacked = useMediaQuery("(width < 64rem)");
  return phone && stacked;
}
