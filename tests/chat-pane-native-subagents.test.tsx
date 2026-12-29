import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatPane, type ChatPaneProps } from "../client/ChatPane";
import type { BotHost } from "../client/data";
import type { PaseoAgent } from "../client/paseo";

const mocked = vi.hoisted(() => ({ subagents: [] as unknown[] }));

vi.mock("react-native", () => ({
  Platform: { OS: "web" },
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const React = await import("react");
  return {
    AgentChat: (props: object) => React.createElement("AgentChat", props),
    Icon: (props: object) => React.createElement("Icon", props),
    useToast: () => ({ error: vi.fn(), show: vi.fn() }),
  };
});
vi.mock("../client/data", () => ({ useChatSubagents: () => ({ data: mocked.subagents }) }));
vi.mock("../client/Avatar", () => ({ Avatar: "Avatar" }));
vi.mock("../client/chat/Composer", () => ({ Composer: "Composer" }));
vi.mock("../client/chat/DriftNotice", () => ({ DriftNotice: "DriftNotice" }));
vi.mock("../client/chat/Stream", () => ({ ChatStream: "ChatStream" }));
vi.mock("../client/chat/SubagentsTrack", () => ({ SubagentsTrack: "SubagentsTrack" }));
vi.mock("../client/BotSidebar", () => ({ StatusWaitingRing: "StatusWaitingRing" }));
vi.mock("../client/i18n/chat", () => ({ chatStrings: {} }));
vi.mock("../client/chat/stream/steps-preference", () => ({ useAgentStepsLevel: () => ["compact", vi.fn()] }));
vi.mock("../client/chat/Bookmarks", () => ({
  BookmarksSheet: "BookmarksSheet",
  useMessageBookmarks: () => ({ ready: false, savedRows: new Set(), bookmarks: [], change: vi.fn() }),
}));
vi.mock("../client/chat/bookmark-reveal", () => ({
  pendingBookmarkReveal: () => null,
  requestBookmarkReveal: vi.fn(),
  takeBookmarkReveal: vi.fn(),
}));
vi.mock("../client/chat/composer/drafts", () => ({ insertDraftText: vi.fn(), useDraftStore: () => ({}) }));
vi.mock("../client/chat/composer/logic", () => ({ composerDraftKey: () => "draft" }));
vi.mock("../client/native", () => ({
  CONTENT_MAX_WIDTH: 820,
  errorText: String,
  nativeTokens: () => ({ interactionHighlight: "#222", foregroundExtraMuted: "#666", statusDotRunning: "#3b82f6" }),
}));
vi.mock("../client/typography", () => ({ ui: (size: number) => size }));
vi.mock("../client/ui/Menu", () => ({ measureAnchor: async () => null }));
vi.mock("../client/ui/HeaderButton", () => ({ HeaderButton: "HeaderButton" }));
vi.mock("../client/web", () => ({ listenForFind: () => undefined }));
vi.mock("../client/i18n", () => ({ useStrings: () => (key: string) => key }));
vi.mock("../client/i18n/surface", () => ({ surfaceStrings: {} }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const colors = { surface0: "#111", surface1: "#181818", surface2: "#242424", foreground: "#eee", foregroundMuted: "#999", border: "#333" } as never;
const host = { api: {} as never, key: "local", label: "Local", isLocal: true, online: true } as BotHost;
const child = { id: "sub-1", title: "Worker", status: "running" } as unknown as PaseoAgent;

function chatState(agent: Record<string, unknown> | null, entries: unknown[] = [{}]) {
  return { entries, agent, loading: false, error: null } as unknown as ChatPaneProps["chat"];
}

function props(overrides: Partial<ChatPaneProps> = {}): ChatPaneProps {
  return {
    colors,
    theme: {} as never,
    bot: { id: "bot-1", name: "Bot", avatar: null } as never,
    host,
    chat: chatState({ status: "idle", title: "Chat", pendingPermissions: [] }),
    chatId: "chat-1",
    panelOpen: false,
    layout: { compact: false, platform: "web" },
    keyboardOpen: false,
    typeVersion: 0,
    nativeChat: true,
    onBotMenu: vi.fn(),
    onTogglePanel: vi.fn(),
    onStart: vi.fn(async () => {}),
    onOpenChat: vi.fn(),
    ...overrides,
  } as ChatPaneProps;
}

let root: ReactTestRenderer | undefined;
async function render(overrides: Partial<ChatPaneProps> = {}) {
  await act(async () => {
    root = create(<ChatPane {...props(overrides)} />);
  });
  return root!.root;
}
const tags = (node: ReactTestInstance, ...types: string[]) => node.findAll((n) => typeof n.type === "string" && types.includes(n.type));
const order = (node: ReactTestInstance, ...types: string[]) => tags(node, ...types).map((n) => n.type as string);

/** The mocked track does not draw its `trailing` slot, so render that element on its own. */
function hintOf(track: ReactTestInstance): ReactTestInstance {
  const trailing = track.props.trailing;
  expect(trailing).toBeDefined();
  let hint!: ReactTestRenderer;
  act(() => {
    hint = create(trailing);
  });
  return hint.root;
}

beforeEach(() => {
  mocked.subagents = [];
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
});

describe("ChatPane native subagents bar", () => {
  it("shows the subagents track between the header and Paseo's chat when the chat has subagents", async () => {
    mocked.subagents = [child];
    const tree = await render({ onOpenAgentInPaseo: vi.fn() });
    const seq = order(tree, "HeaderButton", "SubagentsTrack", "AgentChat");
    expect(seq.lastIndexOf("HeaderButton")).toBeLessThan(seq.indexOf("SubagentsTrack"));
    expect(seq.slice(seq.indexOf("SubagentsTrack"))).toEqual(["SubagentsTrack", "AgentChat"]);
    const track = tags(tree, "SubagentsTrack")[0]!;
    expect(track.props).toMatchObject({ chatId: "chat-1", subagents: [child], compact: false });
    expect(tags(tree, "StatusWaitingRing")).toHaveLength(0);
    expect(order(tree, "Composer")).toEqual([]);
  });

  it("renders nothing extra when the chat has no subagents", async () => {
    const tree = await render({ chat: chatState({ status: "idle", pendingPermissions: [], waitingOn: 2 }) });
    expect(tags(tree, "SubagentsTrack")).toHaveLength(0);
    expect(tags(tree, "StatusWaitingRing")).toHaveLength(0);
    expect(tags(tree, "AgentChat")).toHaveLength(1);
  });

  it("renders no bar for an empty chat or a draft", async () => {
    mocked.subagents = [child];
    const emptyChat = await render({ chat: chatState(null, []) });
    expect(tags(emptyChat, "AgentChat")).toHaveLength(1);
    expect(tags(emptyChat, "SubagentsTrack")).toHaveLength(0);
    expect(tags(emptyChat, "StatusWaitingRing")).toHaveLength(0);
    await act(async () => root!.unmount());
    const emptyWaiting = await render({ chat: chatState({ status: "idle", pendingPermissions: [], waitingOn: 1 }, []) });
    expect(tags(emptyWaiting, "AgentChat")).toHaveLength(1);
    expect(tags(emptyWaiting, "SubagentsTrack")).toHaveLength(0);
    expect(tags(emptyWaiting, "StatusWaitingRing")).toHaveLength(0);
    await act(async () => root!.unmount());
    const draft = await render({ chatId: null });
    expect(tags(draft, "AgentChat")).toHaveLength(0);
    expect(tags(draft, "SubagentsTrack")).toHaveLength(0);
  });

  it("puts the waiting state on the track's own line instead of a separate row", async () => {
    mocked.subagents = [child];
    const tree = await render({ chat: chatState({ status: "idle", pendingPermissions: [], waitingOn: 1 }) });
    expect(order(tree, "StatusWaitingRing", "SubagentsTrack", "AgentChat")).toEqual(["SubagentsTrack", "AgentChat"]);
    const track = tags(tree, "SubagentsTrack")[0]!;
    expect(track.parent!.children).toHaveLength(1);
    const hint = hintOf(track);
    expect(tags(hint, "StatusWaitingRing")).toHaveLength(1);
    expect(tags(hint, "Text").map((n) => n.children)).toEqual([["stream.waitingOnAgents"]]);
    expect(tags(hint, "View")[0]!.props.accessibilityLabel).toBe("stream.waitingOnAgents");
  });

  it("keeps only the ring on a compact layout and reads the waiting text aloud", async () => {
    mocked.subagents = [child];
    const tree = await render({ layout: { compact: true, platform: "web" }, chat: chatState({ status: "idle", pendingPermissions: [], waitingOn: 2 }) });
    const hint = hintOf(tags(tree, "SubagentsTrack")[0]!);
    expect(tags(hint, "StatusWaitingRing")).toHaveLength(1);
    expect(tags(hint, "Text")).toHaveLength(0);
    expect(tags(hint, "View")[0]!.props).toMatchObject({ accessible: true, accessibilityLabel: "stream.waitingOnAgents" });
  });

  it("passes no waiting hint to the track when the parent is not waiting", async () => {
    mocked.subagents = [child];
    const tree = await render({ chat: chatState({ status: "idle", pendingPermissions: [], waitingOn: 0 }) });
    expect(tags(tree, "SubagentsTrack")[0]!.props.trailing).toBeUndefined();
  });

  it("caps the bar to half the pane and lets the track shrink so a long list cannot push the chat out", async () => {
    mocked.subagents = [child];
    const tree = await render();
    const track = tags(tree, "SubagentsTrack")[0]!;
    expect(track.props.shrinkToFit).toBe(true);
    const bar = track.parent!;
    expect(bar.props.style).toMatchObject({ maxHeight: "50%", flexShrink: 1, borderBottomWidth: 1 });
    expect(bar.props.style).not.toHaveProperty("borderTopWidth");
    expect(bar.props.style).not.toHaveProperty("paddingBottom");
  });

  it("keeps the bar and its waiting hint visible but forces the track collapsed while the keyboard is open", async () => {
    mocked.subagents = [child];
    const tree = await render({ keyboardOpen: true, chat: chatState({ status: "idle", pendingPermissions: [], waitingOn: 1 }) });
    expect(order(tree, "SubagentsTrack", "AgentChat")).toEqual(["SubagentsTrack", "AgentChat"]);
    const track = tags(tree, "SubagentsTrack")[0]!;
    expect(track.props.forceCollapsed).toBe(true);
    expect(tags(hintOf(track), "StatusWaitingRing")).toHaveLength(1);
    await act(async () => root!.unmount());
    const closed = await render({ keyboardOpen: false });
    expect(tags(closed, "SubagentsTrack")[0]!.props.forceCollapsed).toBe(false);
  });

  it("keeps the custom view's track above the composer and never shows the waiting row there", async () => {
    mocked.subagents = [child];
    const tree = await render({ nativeChat: false, keyboardOpen: true, chat: chatState({ status: "idle", pendingPermissions: [], waitingOn: 1 }) });
    expect(order(tree, "ChatStream", "SubagentsTrack", "Composer")).toEqual(["ChatStream", "SubagentsTrack", "Composer"]);
    expect(tags(tree, "AgentChat")).toHaveLength(0);
    expect(tags(tree, "StatusWaitingRing")).toHaveLength(0);
    expect(tags(tree, "SubagentsTrack")[0]!.props.shrinkToFit).toBeUndefined();
    expect(tags(tree, "SubagentsTrack")[0]!.props.forceCollapsed).toBeUndefined();
  });

  it("puts the bar under the temporary native bar and above Paseo's chat", async () => {
    mocked.subagents = [child];
    const tree = await render({ onExitTemporaryNative: vi.fn() });
    const ids = tree.findAll((n) => typeof n.type === "string" && (n.props.testID === "bots-temporary-native-bar" || (n.type as string) === "AgentChat" || (n.type as string) === "SubagentsTrack"));
    expect(ids.map((n) => n.type)).toEqual(["View", "SubagentsTrack", "AgentChat"]);
  });
});
