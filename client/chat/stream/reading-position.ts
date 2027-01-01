// Web only. While the column around the chat changes size (a file preview or the settings panel taking a share,
// or the window being resized), keeps a link the reader pressed in place and in sight, and keeps a reader who is
// at the end there. Every other reading position is left to the browser.

type Rect = { top: number; height: number };
type DomElement = {
  clientWidth: number;
  clientHeight: number;
  getBoundingClientRect(): Rect;
  getClientRects(): ArrayLike<Rect>;
  closest?(selector: string): DomElement | null;
};
type InputEventLike = { type: string; key?: string; target: DomElement | null };
type Scroller = DomElement & {
  scrollTop: number;
  scrollHeight: number;
  scroll(options: { top: number; behavior: "instant" }): void;
  addEventListener(type: string, listener: (event: InputEventLike) => void, options?: { passive: boolean }): void;
  removeEventListener(type: string, listener: (event: InputEventLike) => void): void;
};

export const SCROLL_KEYS = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "];
const LINK = 'a[href], [role="link"]';
const INPUTS = ["pointerdown", "wheel", "touchmove", "keydown"];
/** Rows are measured and virtualised again for a while after a resize. */
const SETTLE_FRAMES = 30;

export type ReadingPosition = {
  /** Call before moving the list on purpose, so that neither the link nor the end pulls it back. */
  release(): void;
  dispose(): void;
};

export function keepReadingPosition(list: { getScrollableNode?(): unknown } | null, columnSelector: string, endSlack: number): ReadingPosition {
  const node = list?.getScrollableNode?.() as Scroller | null | undefined;
  const { ResizeObserver: Observer, requestAnimationFrame: raf, cancelAnimationFrame: caf } = globalThis as unknown as {
    ResizeObserver?: new (callback: () => void) => { observe(target: unknown): void; disconnect(): void };
    requestAnimationFrame?(callback: () => void): number;
    cancelAnimationFrame?(id: number): void;
  };
  if (!node || !Observer || !raf || !caf) return { release: () => {}, dispose: () => {} };
  const column = node.closest?.(columnSelector) ?? node;

  const size = () => `${column.clientWidth}x${column.clientHeight}`;
  const place = (element: DomElement) => {
    const rect = element.getClientRects()[0];
    return rect && { top: rect.top - node.getBoundingClientRect().top, height: rect.height };
  };
  const atEnd = () => node.scrollHeight - node.scrollTop - node.clientHeight <= endSlack;

  /** The size `end` belongs to. */
  let measured = size();
  let end = atEnd();
  /** The link pressed last, and how far below the top of the list it was. */
  let link: { element: DomElement; top: number } | null = null;
  let frame: number | null = null;

  const restore = () => {
    let by = 0;
    // A reader at the end stays there: the browser's scroll anchoring can otherwise carry them up as rows rewrap.
    if (end) by = node.scrollHeight - node.clientHeight - node.scrollTop;
    else if (link) {
      const at = place(link.element);
      if (at) by = at.top - Math.min(link.top, Math.max(0, node.clientHeight - at.height));
    }
    if (Math.abs(by) >= 1) node.scroll({ top: node.scrollTop + by, behavior: "instant" });
  };

  const stop = () => {
    if (frame !== null) caf(frame);
    frame = null;
  };

  const settle = () => {
    stop();
    let left = SETTLE_FRAMES;
    const tick = () => {
      restore();
      frame = --left > 0 ? raf(tick) : null;
    };
    tick();
  };

  const release = () => {
    stop();
    link = null;
  };

  // The reader takes over: a press on a link says to keep that link, a press elsewhere or scrolling says nothing.
  const onInput = ({ type, key, target }: InputEventLike) => {
    if (type === "keydown" && key !== "Enter" && !SCROLL_KEYS.includes(key!)) return;
    stop();
    const element = type === "pointerdown" || key === "Enter" ? target?.closest?.(LINK) : null;
    const at = element && place(element);
    link = element && at ? { element, top: at.top } : null;
  };

  // Focus from the keyboard or code scrolls to its target. The pressed link takes focus where it is.
  const onFocus = ({ target }: InputEventLike) => {
    if (target !== link?.element) release();
  };

  // Scrolls during a correction, or from a reflow not yet reported, are not the reader's.
  const onScroll = () => {
    if (frame === null && size() === measured) end = atEnd();
  };

  const observer = new Observer(() => {
    const next = size();
    if (next === measured || !column.clientWidth || !column.clientHeight) return;
    measured = next;
    settle();
  });
  observer.observe(column);
  node.addEventListener("scroll", onScroll);
  node.addEventListener("focusin", onFocus);
  for (const type of INPUTS) node.addEventListener(type, onInput, { passive: true });

  return {
    release,
    dispose: () => {
      stop();
      observer.disconnect();
      node.removeEventListener("scroll", onScroll);
      node.removeEventListener("focusin", onFocus);
      for (const type of INPUTS) node.removeEventListener(type, onInput);
    },
  };
}
