// Web only. The browser keeps a list's scroll offset in pixels, which is another line once the text rewraps.

type Rect = { top: number; bottom: number; height: number };
type DomNode = { nodeType: number; isConnected: boolean; childNodes: ArrayLike<DomNode> };
type DomElement = DomNode & {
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
  firstElementChild: unknown;
  scroll(options: { top: number; behavior: "instant" }): void;
  addEventListener(type: string, listener: (event: InputEventLike) => void, options?: { passive: boolean }): void;
  removeEventListener(type: string, listener: (event: InputEventLike) => void): void;
};
type Range = { setStart(node: DomNode, offset: number): void; setEnd(node: DomNode, offset: number): void; getClientRects(): ArrayLike<Rect> };

/** One character of a text, or a whole element. */
type Spot = { node: DomNode; index?: number };
/** What the reader is looking at, and how far below the top of the list they had it. */
type Anchor = { spot: Spot; top: number; link: boolean };

const LINK = 'a[href], [role="link"]';
const INPUTS = ["pointerdown", "wheel", "touchstart", "keydown"];
/** Frames without a correction after which a resize has settled, and the most it may take. */
const QUIET_FRAMES = 15;
const MAX_FRAMES = 60;
/** Still frames that end a jump: a smooth scroll starts late, and its retries are 100 ms apart. */
const LANDED_FRAMES = 10;

function rectOf({ node, index }: Spot): Rect | null {
  if (!node.isConnected) return null;
  if (index === undefined) return (node as DomElement).getClientRects()[0] ?? null;
  const range = (globalThis as unknown as { document: { createRange(): Range } }).document.createRange();
  range.setStart(node, index);
  range.setEnd(node, index + 1);
  const rect = range.getClientRects()[0];
  return rect && rect.height > 0 ? rect : null;
}

/** The first line of text inside `parent` that starts below `edge`. */
function lineBelow(parent: DomNode, edge: number): Spot | null {
  for (let i = 0; i < parent.childNodes.length; i++) {
    const node = parent.childNodes[i]!;
    if (node.nodeType === 1) {
      if ((node as DomElement).getBoundingClientRect().bottom <= edge) continue;
      const found = lineBelow(node, edge);
      if (found) return found;
    } else if (node.nodeType === 3) {
      const { length } = node as DomNode & { length: number };
      let low = 0;
      let high = length;
      while (low < high) {
        const middle = (low + high) >> 1;
        let probe = middle;
        let rect: Rect | null = null;
        // Collapsed white space has no box.
        while (probe < high && !(rect = rectOf({ node, index: probe }))) probe++;
        if (rect && rect.top < edge - 0.5) low = probe + 1;
        else high = middle;
      }
      while (low < length && !rectOf({ node, index: low })) low++;
      if (low < length) return { node, index: low };
    }
  }
  return null;
}

export type ReadingPosition = {
  /**
   * Call before moving the list on purpose (a find match, a bookmark, the end): the correction under way stops,
   * and later ones start from where the list lands.
   */
  release(): void;
  dispose(): void;
};

/**
 * Keeps the reader of a web list at the same place while the column around it changes size: a file preview or
 * the settings panel taking a share, or the window being resized. At the end they stay at the end. Further up,
 * a link they pressed stays where it was, and in sight; otherwise the top line does. Resizes inside the column
 * (composer, tracks, find bar) are left alone. The target is a position, not a delta, so the browser's own
 * scroll anchoring is never added to it. A deliberate jump always wins over a correction: see `release`.
 */
export function keepReadingPosition(
  list: { getScrollableNode?(): unknown } | null,
  columnSelector: string,
  { endSlack, opening }: { endSlack: number; opening(): boolean },
): ReadingPosition {
  const node = list?.getScrollableNode?.() as Scroller | null | undefined;
  const globals = globalThis as unknown as {
    ResizeObserver?: new (callback: () => void) => { observe(target: unknown): void; disconnect(): void };
    requestAnimationFrame?(callback: () => void): number;
    cancelAnimationFrame?(id: number): void;
  };
  const { ResizeObserver: Observer, requestAnimationFrame: raf, cancelAnimationFrame: caf } = globals;
  if (!node || !Observer || !raf || !caf) return { release: () => {}, dispose: () => {} };
  const column = node.closest?.(columnSelector) ?? node;

  const size = () => `${column.clientWidth}x${column.clientHeight}`;
  const place = (spot: Spot) => {
    const rect = rectOf(spot);
    return rect && { top: rect.top - node.getBoundingClientRect().top, height: rect.height };
  };
  const topLine = (): Anchor | null => {
    const spot = lineBelow(node, node.getBoundingClientRect().top);
    const at = spot && place(spot);
    return spot && at ? { spot, top: at.top, link: false } : null;
  };
  const atEnd = () => node.scrollHeight - node.scrollTop - node.clientHeight <= endSlack;

  /** The size the anchor and `end` belong to. */
  let measured = size();
  let anchor = topLine();
  let end = atEnd();
  let frame: number | null = null;

  /** How far the anchor is from where it should be; a link stays inside a list that got shorter. */
  const drift = (): number | null => {
    const at = anchor && place(anchor.spot);
    if (!anchor || !at) return null;
    return at.top - (anchor.link ? Math.min(anchor.top, Math.max(0, node.clientHeight - at.height)) : anchor.top);
  };

  const holding = () => frame === null && size() === measured;

  /** Follows the reader while the size holds. */
  const track = () => {
    if (!holding()) return;
    const by = drift();
    if (by !== null && Math.abs(by) < 1) return;
    const at = anchor?.link ? place(anchor.spot) : null;
    if (anchor && at && at.top >= 0 && at.top < node.clientHeight) anchor.top = at.top;
    else anchor = topLine();
  };

  const restore = () => {
    // The stream is still landing on the end of a chat it just opened.
    if (opening()) return false;
    // A reader at the end stays there: the browser's scroll anchoring can otherwise carry them up as rows rewrap.
    const by = end ? node.scrollHeight - node.clientHeight - node.scrollTop : drift();
    if (by === null || Math.abs(by) < 1) return false;
    node.scroll({ top: node.scrollTop + by, behavior: "instant" });
    return true;
  };

  const stop = () => {
    if (frame !== null) caf(frame);
    frame = null;
  };

  /** Rows are measured and virtualised again over the next frames, so keep correcting until they hold still. */
  const settle = () => {
    stop();
    let quiet = 0;
    let left = MAX_FRAMES;
    restore();
    const tick = () => {
      quiet = restore() ? 0 : quiet + 1;
      if (quiet < QUIET_FRAMES && --left > 0) {
        frame = raf(tick);
        return;
      }
      frame = null;
      track();
    };
    frame = raf(tick);
  };

  /** True while the events of one pointer press are dispatched, its focus among them. */
  let pressing = false;
  const onInput = (event: InputEventLike) => {
    stop();
    if (event.type === "pointerdown") {
      pressing = true;
      raf(() => { pressing = false; });
    }
    const link = event.type === "pointerdown" || event.key === "Enter" ? event.target?.closest?.(LINK) : null;
    const at = link ? place({ node: link }) : null;
    if (link && at) anchor = { spot: { node: link }, top: at.top, link: true };
    // A press elsewhere lets a link go, and input that cuts a jump short leaves no anchor yet.
    else if (!anchor || anchor.link) anchor = topLine();
    end = atEnd();
  };

  // Only scrolling and input say whether the reader is at the end: output growing below them doesn't.
  const onScroll = () => {
    if (holding()) end = atEnd();
    track();
  };

  /**
   * The jump follows this call. With no anchor there is nothing to correct back to, and holding `frame` keeps
   * `track` from taking one until the list holds still: a smooth scroll is not cut short halfway.
   */
  const release = () => {
    stop();
    anchor = null;
    end = false;
    let last = node.scrollTop;
    let still = 0;
    let left = MAX_FRAMES;
    const tick = () => {
      still = node.scrollTop === last ? still + 1 : 0;
      last = node.scrollTop;
      if (still < LANDED_FRAMES && --left > 0) {
        frame = raf(tick);
        return;
      }
      frame = null;
      measured = size();
      end = atEnd();
      anchor = topLine();
    };
    frame = raf(tick);
  };

  // Focus from the keyboard or code scrolls to its target, which is a jump too. A press focuses in place.
  const onFocus = () => {
    if (!pressing) release();
  };

  const observer = new Observer(() => {
    const next = size();
    if (next === measured) {
      track();
    } else if (column.clientWidth && column.clientHeight) {
      measured = next;
      settle();
    }
  });
  observer.observe(column);
  if (node.firstElementChild) observer.observe(node.firstElementChild);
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
