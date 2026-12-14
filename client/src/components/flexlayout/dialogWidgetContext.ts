import { createContext } from "react";
import type { DialogWidgetId } from "../../stores/preferencesStore.ts";

export const DialogWidgetContext = createContext<DialogWidgetId | null>(null);
