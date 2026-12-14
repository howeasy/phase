import { useContext, type ReactNode } from "react";
import { DraggableWidget } from "./DraggableWidget.tsx";
import { DialogWidgetContext } from "./dialogWidgetContext.ts";
import type { DrawerWidgetId } from "../../stores/preferencesStore.ts";
import { DecisionRecovery } from "../modal/useDecisionRecovery.ts";

type DialogWidgetProps = { className: string; drawer?: DrawerWidgetId | null } & (
  | { children: ReactNode; render?: never; contentClassName?: never }
  | { render: (className: string) => ReactNode; contentClassName: string; children?: never }
);

export function DialogWidget({ children, className, render, contentClassName, drawer }: DialogWidgetProps) {
  const role = useContext(DialogWidgetContext);
  const id = drawer === undefined ? role : drawer;
  const recovery = useContext(DecisionRecovery);
  if (id === null) return render ? render(className) : <div className={className}>{children}</div>;
  const decision = recovery?.id === id ? recovery : null;
  return <DraggableWidget id={id} flexZone={id} className={className} dockGesture="handle" viewportPanel
    surfaceRef={decision?.attach} offsetMode={decision?.atHome ? "home" : "saved"}>
    {render ? render(contentClassName) : children}
  </DraggableWidget>;
}
