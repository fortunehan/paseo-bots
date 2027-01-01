import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatStream, type ChatStreamProps } from "../client/chat/Stream";
import type { ChatState } from "../client/useChat";

const mocked = vi.hoisted(() => ({
  node: null as unknown,
  // Where the list's own ways of moving take the fake list; unset, they do nothing.
  toIndex: undefined as (() => void) | undefined,
  toOffset: undefined as (() => void) | undefined,
  toEnd: undefined as (() => void) | undefined,
  centre: undefined as (() => void) | undefined,
  rows: false,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "web" }, View: "View", Text: "Text", Pressable: "Pressable", ActivityIndicator: "ActivityIndicator",
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
  NativeModules: {},
  TurboModuleRegistry: { get: () => null },
  Animated: { Value: class { setValue() {} }, View: "AnimatedView", timing: () => ({ start: (done: (state: { finished: boolean }) => void) => done({ finished: true }), stop: () => {} }) },
}));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const React = await import("react");
  return {
    FlatList: React.forwardRef((props: { data: unknown[]; renderItem(input: { item: unknown }): import("react").ReactNode }, ref) => {
      React.useImperativeHandle(ref, () => ({ getScrollableNode: () => mocked.node, scrollToOffset: () => mocked.toOffset?.(), scrollToIndex: () => mocked.toIndex?.(), scrollToEnd: vi.fn() }));
      const rows = mocked.rows ? props.data.map((item, index) => React.createElement(React.Fragment, { key: index }, props.renderItem({ item }))) : null;
      return React.createElement("FlatList", props as object, rows);
    }),
    Icon: "Icon", useToast: () => ({ error: vi.fn() }),
  };
});
vi.mock("../client/BotSidebar", () => ({ StatusWaitingRing: "StatusWaitingRing" }));
// The real `rows` module loads for its RowFrame; what else it imports is stubbed.
vi.mock("../client/AttachmentPill", () => ({ AttachmentPill: "AttachmentPill" }));
vi.mock("../client/Markdown", () => ({ Markdown: "Markdown" }));
vi.mock("../client/chat/stream/details", () => ({ ToolCallDetailsContent: "ToolCallDetailsContent" }));
vi.mock("../client/chat/stream/PlanCard", () => ({ PlanCard: "PlanCard" }));
vi.mock("../client/chat/stream/ConnectCard", () => ({ ConnectCard: "ConnectCard" }));
vi.mock("../client/chat/stream/ProposalCard", () => ({ ProposalCard: "ProposalCard" }));
vi.mock("../client/chat/stream/RoutineRunCard", () => ({ RoutineRunCard: "RoutineRunCard" }));
vi.mock("../client/chat/stream/InteractionCard", () => ({ InteractionCard: "InteractionCard" }));
vi.mock("../client/chat/stream/HandoffCard", () => ({ HandoffCard: "HandoffCard" }));
vi.mock("../client/chat/stream/PluginItemCard", () => ({ PluginItemCard: "PluginItemCard" }));
vi.mock("../client/chat/stream/SourceCards", () => ({ SourceCards: "SourceCards" }));
vi.mock("../client/chat/stream/GenuiBlock", () => ({ GenuiBlock: "GenuiBlock" }));
vi.mock("../client/chat/Permission", () => ({ PermissionCard: "PermissionCard" }));
vi.mock("../client/chat/FindBar", () => ({ FindBar: "FindBar" }));
vi.mock("../client/chat/stream/rows", async (load) => ({
  ...await load<typeof import("../client/chat/stream/rows")>(),
  CompletedTurnFooter: "CompletedTurnFooter", RowContent: "RowContent", WaitingIndicator: "WaitingIndicator", WorkingIndicator: "WorkingIndicator",
}));
vi.mock("../client/chat/stream/ui", () => ({ SecondaryButton: "SecondaryButton" }));
vi.mock("../client/native", () => ({ CONTENT_MAX_WIDTH: 800, nativeTokens: () => ({ dark: true }) }));
vi.mock("../client/typography", () => ({ ui: (size: number) => size }));
vi.mock("../client/speech", () => ({ canSpeak: false, speak: vi.fn(), stopSpeaking: vi.fn() }));
vi.mock("../client/sent-attachments", () => ({ sentAttachments: () => [] }));
vi.mock("../client/ui/Tooltip", () => ({ tooltip: () => ({}) }));
vi.mock("../client/web", () => ({
  readWebStorage: () => null,
  scrollWebListToEnd: () => mocked.toEnd?.(),
  scrollIntoView: () => mocked.centre?.(),
  watchWebListSize: () => () => {},
  settleWebListAtEnd: (_list: unknown, onSettled: () => void) => { onSettled(); return () => {}; },
}));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LINE = 20;
const LIST_TOP = 100;
const LINK_ROW = 30;

type Rect = { top: number; height: number };

/**
 * A list of 60 paragraphs of 400 characters, ten pixels each, and one one-line link: a narrower column wraps
 * them into more lines. Like a browser, it keeps the scroll offset in pixels through a resize.
 */
function fakeList() {
  const column = { clientWidth: 800, clientHeight: 600 };
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  /** Height the composer and tracks under the list take from the column. */
  let below = 100;
  /** Extra height at the start of the list, as a row measured again would add. */
  let above = 0;
  let extra = 0;
  let offset = 0;
  /** Times the code under test has written the scroll offset. */
  let writes = 0;

  const lengths = Array.from({ length: 60 }, (_, row) => (row === LINK_ROW ? 10 : 400));
  const lines = (row: number) => Math.ceil(lengths[row]! / Math.floor(column.clientWidth / 10));
  const rowTop = (row: number) => above + lengths.slice(0, row).reduce((sum, _, i) => sum + lines(i) * LINE, 0);
  const rect = (top: number, height: number): Rect => ({ top: LIST_TOP + top - node.scrollTop, height });

  const rows = lengths.map((_, row) => {
    const element = {
      getClientRects: () => [rect(rowTop(row), lines(row) * LINE)],
      closest: (selector: string): unknown => (row === LINK_ROW && selector.startsWith("a[href]") ? element : null),
    };
    return element;
  });
  const total = () => rowTop(lengths.length) + extra;
  const node = {
    get clientWidth() { return column.clientWidth; },
    get clientHeight() { return column.clientHeight && column.clientHeight - below; },
    get scrollHeight() { return total(); },
    get scrollTop() { return Math.max(0, Math.min(offset, total() - node.clientHeight)); },
    getBoundingClientRect: () => ({ top: LIST_TOP, height: node.clientHeight }),
    getClientRects: () => [],
    closest: (selector: string) => (selector === '[data-testid="bots-custom-chat"]' ? column : null),
    scroll: ({ top }: { top: number }) => { writes += 1; moveTo(top); },
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)),
    removeEventListener: (type: string, listener: (event: unknown) => void) => listeners.get(type)?.delete(listener),
  };
  const emit = (type: string, event: object = {}) => { for (const listener of listeners.get(type) ?? []) listener({ type, target: node, ...event }); };
  const moveTo = (top: number) => {
    offset = Math.max(0, Math.min(top, total() - node.clientHeight));
    emit("scroll");
  };

  const resizes = new Set<() => void>();
  const frames = new Map<number, () => void>();
  let frame = 0;
  vi.stubGlobal("ResizeObserver", class {
    constructor(private callback: () => void) {}
    observe() { resizes.add(this.callback); }
    disconnect() { resizes.delete(this.callback); }
  });
  vi.stubGlobal("requestAnimationFrame", (callback: () => void) => { frames.set(++frame, callback); return frame; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));

  return {
    node,
    listeners,
    emit,
    link: rows[LINK_ROW]!,
    /** Where the link's row starts, from the top of the list. */
    linkAt: () => rect(rowTop(LINK_ROW), LINE).top - LIST_TOP,
    fromEnd: () => node.scrollHeight - node.clientHeight - node.scrollTop,
    /** The browser moving the list by itself, or code jumping elsewhere. */
    jump: moveTo,
    writes: () => writes,
    size: (width: number, height = column.clientHeight) => {
      Object.assign(column, { clientWidth: width, clientHeight: height });
      // A browser clamps the offset to the new layout for good; a hidden list keeps it.
      if (width && height) offset = node.scrollTop;
    },
    compose: (height: number) => { below = height; },
    measureAbove: (height: number) => { above += height; },
    grow: (height: number) => { extra += height; },
    observed: () => { for (const callback of [...resizes]) callback(); },
    frames: (count = 40) => {
      for (let i = 0; i < count; i++) {
        const due = [...frames.values()];
        frames.clear();
        for (const callback of due) callback();
      }
    },
  };
}

let root: ReactTestRenderer | undefined;
let list: ReturnType<typeof fakeList>;

beforeEach(() => { list = fakeList(); mocked.node = list.node; });
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
  vi.unstubAllGlobals();
});

async function mount(platform: ChatStreamProps["platform"] = "web") {
  const chat: ChatState = {
    entries: [{ seqStart: 1, seqEnd: 1, timestamp: new Date(0).toISOString(), provider: "claude", item: { type: "assistant_message", text: "answer" } }] as ChatState["entries"],
    agent: null, loading: false, error: null, hasOlder: false, loadingOlder: false, retrying: false, loadOlder: vi.fn(), retry: vi.fn(),
  };
  await act(async () => {
    root = create(<ChatStream colors={{} as never} theme={{ colors: {} } as never} chat={chat} api={null} agentId="chat" compact={false} platform={platform} keyboardOpen={false} typeVersion={0} />);
  });
}

/** The reader takes hold of the list and scrolls to `top`. */
async function read(top: number) {
  await act(async () => { root!.root.findAllByType("View" as never)[0]!.props.onWheel?.(); });
  list.emit("wheel");
  list.jump(top);
}

/** The reader scrolls until the link is `at` pixels below the top of the list, and presses it. */
async function pressLink(at = 300) {
  await read(list.node.scrollTop + list.linkAt() - at);
  list.emit("pointerdown", { target: list.link });
}

/** The column changes size and the browser reports it. */
function resize(width: number, height?: number) {
  list.size(width, height);
  list.observed();
  list.frames();
}

describe("reading position in the web chat", () => {
  it("never writes the offset for a reader who pressed no link and is not at the end", async () => {
    await mount();
    await read(4010);
    resize(400);
    resize(800);
    resize(800, 340);
    expect(list.writes()).toBe(0);
  });

  it("keeps a pressed link where it was when the column narrows and widens", async () => {
    await mount();
    await pressLink();
    resize(400);
    expect(list.linkAt()).toBe(300);
    resize(800);
    expect(list.linkAt()).toBe(300);
  });

  it("keeps a link chosen with Enter", async () => {
    await mount();
    await read(list.linkAt() - 300);
    list.emit("keydown", { key: "Enter", target: list.link });
    resize(400);
    expect(list.linkAt()).toBe(300);
  });

  it("brings a pressed link into a list that got shorter, and puts it back after", async () => {
    await mount();
    await pressLink(400);
    resize(800, 340);
    expect(list.linkAt()).toBe(240 - LINE);
    resize(800, 600);
    expect(list.linkAt()).toBe(400);
  });

  it("keeps correcting while rows are measured again", async () => {
    await mount();
    await pressLink();
    list.size(400);
    list.observed();
    list.measureAbove(120);
    list.frames(2);
    expect(list.linkAt()).toBe(300);
  });

  it.each<[string, string, object]>([
    ["turns the wheel", "wheel", {}],
    ["drags with a finger", "touchmove", {}],
    ["presses a scrolling key", "keydown", { key: "PageUp" }],
    ["presses somewhere else, such as the scrollbar", "pointerdown", {}],
  ])("lets go of a pressed link when the reader %s", async (_name, type, event) => {
    await mount();
    await pressLink();
    list.emit(type, event);
    list.jump(2005);
    resize(400);
    expect(list.writes()).toBe(0);
  });

  it("keeps a pressed link through a key that does not scroll", async () => {
    await mount();
    await pressLink();
    list.emit("keydown", { key: "Meta", target: list.link });
    resize(400);
    expect(list.linkAt()).toBe(300);
  });

  it("keeps a reader at the end there when the rows rewrap", async () => {
    await mount();
    await read(100_000);
    resize(400);
    expect(list.fromEnd()).toBe(0);
    resize(800);
    expect(list.fromEnd()).toBe(0);
  });

  it("still counts a reader as at the end while output grows under them", async () => {
    await mount();
    await read(100_000);
    list.grow(300);
    list.observed();
    resize(400);
    expect(list.fromEnd()).toBe(0);
  });

  it("lets a reader scroll away from the end while a correction is running", async () => {
    await mount();
    await read(100_000);
    list.size(400);
    list.observed();
    await read(2005);
    list.frames();
    expect(list.node.scrollTop).toBe(2005);
  });

  it("is not misled by the browser scrolling before it reports the resize", async () => {
    await mount();
    await read(100_000);
    list.size(400);
    list.jump(4300);
    list.observed();
    list.frames();
    expect(list.fromEnd()).toBe(0);
  });

  it("leaves resizes inside the column, such as a taller composer, alone", async () => {
    await mount();
    await pressLink(400);
    list.compose(360);
    list.observed();
    list.frames();
    expect(list.writes()).toBe(0);
  });

  it("ignores a column hidden and shown again at the same size", async () => {
    await mount();
    await pressLink();
    resize(0, 0);
    resize(800, 600);
    expect(list.writes()).toBe(0);
  });

  it("stops watching when the chat goes", async () => {
    await mount();
    await pressLink();
    await act(async () => root!.unmount());
    root = undefined;
    resize(400);
    expect(list.writes()).toBe(0);
    expect([...list.listeners.values()].reduce((sum, set) => sum + set.size, 0)).toBe(0);
  });

  it.each(["ios", "android"] as const)("does not touch the %s list", async (platform) => {
    await mount(platform);
    expect(list.listeners.size).toBe(0);
  });
});

/** Every move the stream makes on purpose, taken while a resize is still being corrected. */
describe("a deliberate jump during a correction", () => {
  const TARGET = 2000;
  const message = (seq: number, type: "user_message" | "assistant_message") =>
    ({ seqStart: seq, seqEnd: seq, timestamp: new Date(0).toISOString(), provider: "claude", item: { type, text: `answer ${seq}` } });
  const entries = [message(1, "user_message"), message(2, "assistant_message"), message(3, "user_message"), message(4, "assistant_message")] as ChatState["entries"];

  beforeEach(() => { mocked.toIndex = () => list.jump(TARGET); });
  afterEach(() => {
    Object.assign(mocked, { toIndex: undefined, toOffset: undefined, toEnd: undefined, centre: undefined, rows: false });
    vi.useRealTimers();
  });

  async function open(overrides: Partial<ChatStreamProps> = {}) {
    const chat: ChatState = { entries, agent: { status: "idle", pendingPermissions: [] } as never, loading: false, error: null, hasOlder: false, loadingOlder: false, retrying: false, loadOlder: vi.fn(), retry: vi.fn() };
    const props: ChatStreamProps = { colors: { surface2: "#222" } as never, theme: { colors: {} } as never, chat, api: null, agentId: "chat", compact: false, platform: "web", keyboardOpen: false, typeVersion: 0, ...overrides };
    await act(async () => { root = create(<ChatStream {...props} />, { createNodeMock: () => ({}) }); });
    const find = () => root!.root.findByType("FindBar" as never).props;
    return {
      chat,
      list: () => root!.root.findByType("FlatList" as never).props,
      surface: () => root!.root.findAllByType("View" as never)[0]!.props,
      update: async (patch: Partial<ChatStreamProps>) => { Object.assign(props, patch); await act(async () => { root!.update(<ChatStream {...props} />); }); },
      search: async () => { await act(async () => find().onQuery("answer")); },
      older: async () => { await act(async () => find().onOlder()); },
      newer: async () => { await act(async () => find().onNewer()); },
    };
  }

  /** The column changes size; the correction is still under way when this returns. */
  function correcting(width = 400) {
    list.size(width);
    list.observed();
  }

  it("lands a new search, and the previous and next match", async () => {
    const view = await open({ findOpen: true });
    await pressLink();
    correcting();
    await view.search();
    list.frames();
    expect(list.node.scrollTop).toBe(TARGET);
    mocked.toIndex = () => list.jump(1000);
    await pressLink();
    correcting(800);
    await view.older();
    list.frames();
    expect(list.node.scrollTop).toBe(1000);
    mocked.toIndex = () => list.jump(3000);
    await pressLink();
    correcting(400);
    await view.newer();
    list.frames();
    expect(list.node.scrollTop).toBe(3000);
  });

  it("lands a bookmark", async () => {
    const view = await open();
    await pressLink();
    correcting();
    await view.update({
      onRevealComplete: vi.fn(),
      revealBookmark: { botId: "bot", hostId: "host", chatId: "chat", rowKey: "e2", role: "assistant", chatTitle: "", messageAt: 0, createdAt: new Date(0).toISOString() },
    });
    list.frames();
    expect(list.node.scrollTop).toBe(TARGET);
  });

  it("lands a far match, whose first try fails and is retried", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    mocked.toOffset = () => list.jump(1500);
    const view = await open({ findOpen: true });
    await pressLink();
    correcting();
    mocked.toIndex = () => view.list().onScrollToIndexFailed({ index: 3, averageItemLength: 100 });
    await view.search();
    list.frames();
    expect(list.node.scrollTop).toBe(1500);
    mocked.toIndex = () => list.jump(TARGET);
    correcting(800);
    await act(async () => { vi.advanceTimersByTime(100); });
    list.frames();
    expect(list.node.scrollTop).toBe(TARGET);
  });

  it("lets the match centre itself when its row renders", async () => {
    mocked.centre = () => list.jump(2200);
    const view = await open({ findOpen: true });
    await pressLink();
    await view.search();
    list.frames();
    correcting();
    mocked.rows = true;
    await view.update({});
    list.frames();
    expect(list.node.scrollTop).toBe(2200);
  });

  it("keeps a pressed link when a highlighted row mounts again and re-centres", async () => {
    mocked.centre = () => list.jump(2200);
    mocked.rows = true;
    const view = await open({ findOpen: true });
    await read(4010);
    await view.search();
    list.frames();
    await pressLink();
    mocked.rows = false;
    await view.update({});
    correcting();
    mocked.rows = true;
    await view.update({});
    list.frames();
    expect(list.linkAt()).toBe(300);
  });

  it.each(["sending a message", "the scroll-to-bottom button"])("keeps a reader at the end from then on after %s", async (how) => {
    mocked.toEnd = () => list.jump(100_000);
    const view = await open();
    await pressLink();
    await act(async () => view.list().onScroll({ nativeEvent: { contentOffset: { y: list.node.scrollTop }, contentSize: { height: 9000 }, layoutMeasurement: { height: 500 } } }));
    correcting();
    if (how === "sending a message") await view.update({ chat: { ...view.chat, entries: [...entries, message(5, "user_message")] as ChatState["entries"] } });
    else await act(async () => root!.root.findByProps({ accessibilityLabel: "Scroll to bottom" }).props.onPress());
    list.frames();
    expect(list.fromEnd()).toBe(0);
    // The next press is on something beside the list, such as the find bar.
    await act(async () => view.surface().onPointerDown());
    resize(300);
    expect(list.fromEnd()).toBe(0);
  });

  it("does not pin a reader back to an end they searched away from", async () => {
    const view = await open({ findOpen: true });
    await read(100_000);
    correcting();
    await view.search();
    list.frames();
    expect(list.node.scrollTop).toBe(TARGET);
  });

  it("does not go back to a link pressed before the jump", async () => {
    const view = await open({ findOpen: true });
    await pressLink();
    await view.search();
    resize(400);
    resize(800);
    expect(list.writes()).toBe(0);
  });

  it("lets a jump that is still moving finish", async () => {
    mocked.toIndex = () => list.jump(1500);
    const view = await open({ findOpen: true });
    await pressLink();
    await view.search();
    correcting();
    list.frames(3);
    list.jump(TARGET);
    list.frames();
    expect(list.node.scrollTop).toBe(TARGET);
  });

  it("goes back to keeping a link as soon as the reader presses one", async () => {
    const view = await open({ findOpen: true });
    await read(4010);
    await view.search();
    await pressLink();
    resize(400);
    expect(list.linkAt()).toBe(300);
  });

  it("does not undo the browser scrolling to what the keyboard or code focused", async () => {
    await open();
    await pressLink();
    correcting();
    list.emit("focusin", { target: list.node });
    list.jump(TARGET);
    list.frames();
    expect(list.node.scrollTop).toBe(TARGET);
  });

  it("keeps a pressed link when the press focuses it", async () => {
    await open();
    await pressLink();
    list.emit("focusin", { target: list.link });
    resize(400);
    expect(list.linkAt()).toBe(300);
  });
});
