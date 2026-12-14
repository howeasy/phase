import { useContext, type ReactNode } from "react";
import { DraggableWidget } from "./DraggableWidget.tsx";
import { DialogWidgetContext } from "./dialogWidgetContext.ts";
import { FloatingWidgetHost } from "./FloatingWidgetHost.tsx";

type DialogWidgetProps = { className: string; localHost?: boolean } & (
  | { children: ReactNode; render?: never; contentClassName?: never }
  | { render: (className: string) => ReactNode; contentClassName: string; children?: never }
);

export function DialogWidget({ children, className, render, contentClassName, localHost }: DialogWidgetProps) {
  const id = useContext(DialogWidgetContext);
  if (id === null) return render ? render(className) : <div className={className}>{children}</div>;
  const widget = <DraggableWidget id={id} flexZone={id} className={className} dockGesture="handle">
    {render ? render(contentClassName) : children}
  </DraggableWidget>;
  return localHost ? <FloatingWidgetHost layer="dialog">{widget}</FloatingWidgetHost> : widget;
}
