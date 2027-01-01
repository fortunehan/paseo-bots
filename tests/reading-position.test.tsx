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

type Rect = { top: number; bottom: number; height: number };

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

  const lengths = Array.from({ length: 60 }, (_, row) => (row === LINK_ROW ? 10 : 400));
  const lines = (row: number) => Math.ceil(lengths[row]! / Math.floor(column.clientWidth / 10));
  const rowTop = (row: number) => above + lengths.slice(0, row).reduce((sum, _, i) => sum + lines(i) * LINE, 0);
  const rect = (top: number, height: number): Rect => ({ top: LIST_TOP + top - node.scrollTop, bottom: LIST_TOP + top - node.scrollTop + height, height });
  const charRect = (row: number, index: number) => rect(rowTop(row) + Math.floor(index / Math.floor(column.clientWidth / 10)) * LINE, LINE);

  const texts = lengths.map((length, row) => ({ nodeType: 3, isConnected: true, childNodes: [], length, row }));
  const rows = texts.map((text, row) => {
    const element = {
      nodeType: 1, isConnected: true, childNodes: [text], clientWidth: 0, clientHeight: 0,
      getBoundingClientRect: () => rect(rowTop(row), lines(row) * LINE),
      getClientRects: () => [rect(rowTop(row), lines(row) * LINE)],
      closest: (selector: string): unknown => (row === LINK_ROW && selector.startsWith("a[href]") ? element : null),
    };
    return element;
  });
  const total = () => rowTop(lengths.length) + extra;
  const content = { nodeType: 1, isConnected: true, childNodes: rows, getBoundingClientRect: () => rect(0, total()) };
  const node = {
    nodeType: 1, isConnected: true, childNodes: [content], firstElementChild: content,
    get clientWidth() { return column.clientWidth; },
    get clientHeight() { return column.clientHeight && column.clientHeight - below; },
    get scrollHeight() { return total(); },
    get scrollTop() { return Math.max(0, Math.min(offset, total() - node.clientHeight)); },
    getBoundingClientRect: () => ({ top: LIST_TOP, bottom: LIST_TOP + node.clientHeight, height: node.clientHeight }),
    getClientRects: () => [],
    closest: (selector: string) => (selector === '[data-testid="bots-custom-chat"]' ? column : null),
    scroll: ({ top }: { top: number }) => moveTo(top),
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
  vi.stubGlobal("document", {
    createRange: () => {
      let text: (typeof texts)[number];
      let index = 0;
      return {
        setStart: (start: never, at: number) => { text = start; index = at; },
        setEnd: () => {},
        getClientRects: () => [charRect(text.row, index)],
      };
    },
  });

  return {
    node,
    listeners,
    emit,
    link: rows[LINK_ROW]!,
    /** Where a row's character is, from the top of the list. */
    at: (row: number, index = 0) => charRect(row, index).top - LIST_TOP,
    /** The first line in sight, as the row and the character that starts it. */
    topLine: () => {
      for (let row = 0; row < lengths.length; row++) {
        for (let index = 0; index < lengths[row]!; index += Math.floor(column.clientWidth / 10)) {
          if (charRect(row, index).top >= LIST_TOP) return { row, index };
        }
      }
      throw new Error("no line in sight");
    },
    fromEnd: () => node.scrollHeight - node.clientHeight - node.scrollTop,
    /** The browser moving the list by itself, or code jumping elsewhere. */
    jump: moveTo,
    size: (width: number, height = column.clientHeight) => {
      Object.assign(column, { clientWidth: width, clientHeight: height });
      // A browser clamps the offset to the new layout for good; a hidden list keeps it.
      if (width && height) offset = node.scrollTop;
    },
    compose: (height: number) => { below = height; },
    measureAbove: (height: number) => { above += height; },
    grow: (height: number) => { extra += height; },
    observed: () => { for (const callback of [...resizes]) callback(); },
    frames: (count = 30) => {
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

/** The column changes size and the browser reports it. */
function resize(width: number, height?: number) {
  list.size(width, height);
  list.observed();
  list.frames();
}

describe("reading position in the web chat", () => {
  it("keeps the top line of a reader in the history when the column narrows and widens again", async () => {
    await mount();
    await read(4010);
    const line = list.topLine();
    const before = list.at(line.row, line.index);
    resize(400);
    expect(list.at(line.row, line.index)).toBe(before);
    resize(800);
    expect(list.node.scrollTop).toBe(4010);
  });

  it("keeps a pressed link where it was, rather than the top line", async () => {
    await mount();
    await read(list.at(LINK_ROW) - 300);
    list.emit("pointerdown", { target: list.link });
    resize(400);
    expect(list.at(LINK_ROW)).toBe(300);
    resize(800);
    expect(list.at(LINK_ROW)).toBe(300);
  });

  it("keeps a link chosen with Enter", async () => {
    await mount();
    await read(list.at(LINK_ROW) - 300);
    list.emit("keydown", { key: "Enter", target: list.link });
    resize(400);
    expect(list.at(LINK_ROW)).toBe(300);
  });

  it("brings a pressed link into a list that got shorter, and puts it back after", async () => {
    await mount();
    await read(list.at(LINK_ROW) - 400);
    list.emit("pointerdown", { target: list.link });
    resize(800, 340);
    expect(list.at(LINK_ROW)).toBe(240 - LINE);
    resize(800, 600);
    expect(list.at(LINK_ROW)).toBe(400);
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

  it("leaves resizes inside the column, such as a taller composer, alone", async () => {
    await mount();
    await read(list.at(LINK_ROW) - 400);
    const top = list.node.scrollTop;
    list.emit("pointerdown", { target: list.link });
    list.compose(360);
    list.observed();
    list.frames();
    expect(list.node.scrollTop).toBe(top);
  });

  it("is not misled by the browser scrolling before it reports the resize", async () => {
    await mount();
    await read(4010);
    const line = list.topLine();
    const before = list.at(line.row, line.index);
    list.size(400);
    list.jump(4300);
    list.observed();
    list.frames();
    expect(list.at(line.row, line.index)).toBe(before);
  });

  it("keeps correcting while rows are measured again", async () => {
    await mount();
    await read(4010);
    const line = list.topLine();
    const before = list.at(line.row, line.index);
    list.size(400);
    list.observed();
    list.measureAbove(120);
    list.frames(2);
    expect(list.at(line.row, line.index)).toBe(before);
  });

  it("follows a reader who scrolls on after the resize", async () => {
    await mount();
    await read(list.at(LINK_ROW) - 300);
    list.emit("pointerdown", { target: list.link });
    resize(400);
    await read(2005);
    const line = list.topLine();
    const before = list.at(line.row, line.index);
    resize(800);
    expect(list.at(line.row, line.index)).toBe(before);
  });

  it("lets go of a pressed link the list jumps away from", async () => {
    await mount();
    await read(list.at(LINK_ROW) - 300);
    list.emit("pointerdown", { target: list.link });
    list.jump(2005);
    const line = list.topLine();
    const before = list.at(line.row, line.index);
    resize(400);
    expect(list.at(line.row, line.index)).toBe(before);
  });

  it("ignores a column hidden and shown again at the same size", async () => {
    await mount();
    await read(4010);
    resize(0, 0);
    resize(800, 600);
    expect(list.node.scrollTop).toBe(4010);
  });

  it("leaves a chat that is still opening to land on its end", async () => {
    await mount();
    list.jump(4010);
    resize(400);
    expect(list.node.scrollTop).toBe(4010);
  });

  it("stops watching when the chat goes", async () => {
    await mount();
    await read(4010);
    await act(async () => root!.unmount());
    root = undefined;
    resize(400);
    expect(list.node.scrollTop).toBe(4010);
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

  function topLine() {
    const { row, index } = list.topLine();
    const before = list.at(row, index);
    return { held: () => expect(list.at(row, index)).toBe(before) };
  }

  it("lands a new search, and the previous and next match", async () => {
    const view = await open({ findOpen: true });
    await read(4010);
    correcting();
    await view.search();
    list.frames();
    expect(list.node.scrollTop).toBe(TARGET);
    mocked.toIndex = () => list.jump(1000);
    correcting(800);
    await view.older();
    list.frames();
    expect(list.node.scrollTop).toBe(1000);
    mocked.toIndex = () => list.jump(3000);
    correcting(400);
    await view.newer();
    list.frames();
    expect(list.node.scrollTop).toBe(3000);
  });

  it("lands a bookmark", async () => {
    const view = await open();
    await read(4010);
    correcting();
    await view.update({
      onRevealComplete: vi.fn(),
      revealBookmark: { botId: "bot", hostId: "host", chatId: "chat", rowKey: "e2", role: "assistant", chatTitle: "", messageAt: 0, createdAt: new Date(0).toISOString() },
    });
    list.frames();
    expect(list.node.scrollTop).toBe(TARGET);
  });

  it("lands a far match, whose first try and retry come later", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    mocked.toOffset = () => list.jump(1500);
    const view = await open();
    await read(4010);
    correcting();
    await act(async () => view.list().onScrollToIndexFailed({ index: 3, averageItemLength: 100 }));
    list.frames();
    expect(list.node.scrollTop).toBe(1500);
    correcting(800);
    await act(async () => { vi.advanceTimersByTime(100); });
    list.frames();
    expect(list.node.scrollTop).toBe(TARGET);
  });

  it("lets the match centre itself when its row renders", async () => {
    mocked.centre = () => list.jump(2200);
    const view = await open({ findOpen: true });
    await read(4010);
    await view.search();
    list.frames();
    correcting();
    mocked.rows = true;
    await view.update({});
    list.frames();
    expect(list.node.scrollTop).toBe(2200);
  });

  it("does not take a centred row mounting again for a jump", async () => {
    mocked.centre = () => list.jump(2200);
    mocked.rows = true;
    const view = await open({ findOpen: true });
    await read(4010);
    await view.search();
    list.frames();
    await read(4010);
    const line = topLine();
    mocked.rows = false;
    await view.update({});
    correcting();
    mocked.rows = true;
    await view.update({});
    list.frames();
    line.held();
  });

  it.each(["sending a message", "the scroll-to-bottom button"])("keeps a reader at the end from then on after %s", async (how) => {
    mocked.toEnd = () => list.jump(100_000);
    const view = await open();
    await read(4010);
    await act(async () => view.list().onScroll({ nativeEvent: { contentOffset: { y: 4010 }, contentSize: { height: 9000 }, layoutMeasurement: { height: 500 } } }));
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

  it("corrects from where the jump landed, not from a link pressed before it", async () => {
    const view = await open({ findOpen: true });
    await read(list.at(LINK_ROW) - 300);
    list.emit("pointerdown", { target: list.link });
    correcting();
    await view.search();
    list.frames();
    const line = topLine();
    resize(800);
    line.held();
    resize(400);
    expect(list.node.scrollTop).toBe(TARGET);
  });

  it("keeps the place of a jump that had nowhere to move", async () => {
    mocked.toIndex = undefined;
    const view = await open({ findOpen: true });
    await read(4010);
    await view.search();
    list.frames();
    const line = topLine();
    resize(400);
    line.held();
  });

  it("lets a jump that is still moving finish, and starts from where it lands", async () => {
    mocked.toIndex = () => list.jump(1500);
    const view = await open({ findOpen: true });
    await read(4010);
    await view.search();
    list.frames(3);
    correcting();
    list.frames(3);
    list.jump(TARGET);
    list.frames();
    expect(list.node.scrollTop).toBe(TARGET);
    const line = topLine();
    resize(800);
    line.held();
  });

  it("goes back to correcting as soon as the reader takes the list", async () => {
    const view = await open({ findOpen: true });
    await read(4010);
    await view.search();
    await read(3005);
    const line = topLine();
    resize(400);
    line.held();
  });

  it("still has a place to keep when a press, without scrolling, cuts a jump's landing short", async () => {
    const view = await open({ findOpen: true });
    await read(4010);
    await view.search();
    list.emit("pointerdown", { target: list.node });
    const line = topLine();
    resize(400);
    line.held();
  });

  it("does not undo the browser scrolling to what the keyboard or code focused", async () => {
    await open();
    await read(4010);
    list.emit("pointerdown", { target: list.node });
    list.frames(1);
    correcting();
    list.emit("focusin", { target: list.link });
    list.jump(TARGET);
    list.frames();
    expect(list.node.scrollTop).toBe(TARGET);
  });

  it("keeps correcting when a press is what focused", async () => {
    await open();
    await read(list.at(LINK_ROW) - 300);
    list.emit("pointerdown", { target: list.link });
    list.emit("focusin", { target: list.link });
    resize(400);
    expect(list.at(LINK_ROW)).toBe(300);
  });
});
