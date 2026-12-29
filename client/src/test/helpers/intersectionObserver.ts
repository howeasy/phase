import { vi } from "vitest";

interface ObserverRecord {
  callback: IntersectionObserverCallback;
  targets: Set<Element>;
}

export interface IntersectionObserverStub {
  reveal: (...elements: Element[]) => void;
  revealAll: () => void;
}

export function stubIntersectionObserver(): IntersectionObserverStub {
  const observers: ObserverRecord[] = [];
  vi.stubGlobal("IntersectionObserver", class {
    private readonly record: ObserverRecord;

    constructor(callback: IntersectionObserverCallback) {
      this.record = { callback, targets: new Set() };
      observers.push(this.record);
    }

    observe(target: Element) { this.record.targets.add(target); }
    unobserve(target: Element) { this.record.targets.delete(target); }
    disconnect() { this.record.targets.clear(); }
    takeRecords(): IntersectionObserverEntry[] { return []; }
  });

  const report = (elements: Iterable<Element>) => {
    for (const element of elements) {
      for (const observer of observers) {
        if (!observer.targets.has(element)) continue;
        observer.callback(
          [{ isIntersecting: true, intersectionRatio: 1, target: element } as IntersectionObserverEntry],
          {} as IntersectionObserver,
        );
      }
    }
  };

  return {
    reveal: (...elements: Element[]) => report(elements),
    revealAll: () => report(observers.flatMap((observer) => [...observer.targets])),
  };
}
