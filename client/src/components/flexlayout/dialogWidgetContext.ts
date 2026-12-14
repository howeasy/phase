import { createContext } from "react";
import type { DialogWidgetId, DrawerWidgetId } from "../../stores/preferencesStore.ts";

export const DialogWidgetContext = createContext<DialogWidgetId | DrawerWidgetId | null>(null);
