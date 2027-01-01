import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { useEffect } from "react";
import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BotsSurface } from "../client/BotsSurface";
import { DeviceStore } from "../client/device-store";
import {
  createCustomChatLinkHandlers,
  CUSTOM_CHAT_TEST_ID,
  LINK_HREF_ATTRIBUTE,
  NATIVE_CHAT_TEST_ID,
  type ActiveChatFileContext,
  type FileLinkEvent,
  type FileLinkNode,
} from "../client/file-link-click";
import { readChatFilePreview } from "../server/file-preview";
import type { DeviceStorageValues } from "../shared/device-storage";
import type { ParsedFileLink } from "../shared/file-link";
import { makeBot } from "./helpers";

const env = vi.hoisted(() => ({
  isLocal: true,
  visible: true,
  touchScreen: false,
  hover: true,
  mounts: { stream: 0, composer: 0 },
  toastError: vi.fn(),
  layoutOpen: vi.fn(),
}));

const device = new DeviceStore();
const bot = makeBot({ cwd: "/work" });

vi.mock("@getpaseo/plugin/client", () => ({
  useRpc: () => async () => ({ systemPrompt: "" }),
  useSettings: () => ({ status: "ready", values: { bots: [bot], history: [] } }),
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({
  AgentChat: () => null,
  useToast: () => ({ error: env.toastError, show: vi.fn() }),
  ExternalLink: "ExternalLink",
  Icon: "Icon",
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({}),
  useQueryClient: () => ({ cancelQueries: vi.fn(), setQueryData: vi.fn(), getQueryData: () => [], invalidateQueries: vi.fn() }),
}));
vi.mock("../client/data", () => {
  const host = () => ({ key: "local", label: "Local", isLocal: env.isLocal, online: true, api: {} });
  return {
    useBotHost: host,
    useHostResolver: () => host,
    useProviders: () => ({}),
    useProviderControls: () => ({}),
    useAgentProfiles: () => ({}),
    useChatSubagents: () => ({}),
    useChatInvalidation: vi.fn(),
  };
});
vi.mock("../client/useChat", () => ({
  useChat: () => ({ entries: [{}], loading: false, error: null, agent: { workspaceId: "ws-1", cwd: "/work", status: "idle", pendingPermissions: [] } }),
}));
vi.mock("../client/plugin-client", () => ({
  getPluginClient: () => ({ workspaceLayout: () => ({ open: env.layoutOpen }) }),
  playAudioDataUrl: null,
}));
vi.mock("../client/FilePreviewPane", async (load) => ({
  ...await load<typeof import("../client/FilePreviewPane")>(),
  FilePreviewPane: "FilePreviewPane",
}));
vi.mock("../client/web", async (load) => ({
  ...await load<typeof import("../client/web")>(),
  hasTouchScreen: () => env.touchScreen,
  hoverCapable: () => env.hover,
}));
vi.mock("../client/chat/Stream", async () => {
  const React = await import("react");
  return {
    ChatStream: (props: object) => {
      React.useEffect(() => { env.mounts.stream += 1; }, []);
      return React.createElement("ChatStream", props);
    },
  };
});
vi.mock("../client/chat/Composer", async () => {
  const React = await import("react");
  return {
    Composer: (props: object) => {
      React.useEffect(() => { env.mounts.composer += 1; }, []);
      return React.createElement("Composer", props);
    },
  };
});
vi.mock("../client/chat/DriftNotice", () => ({ DriftNotice: "DriftNotice" }));
vi.mock("../client/chat/SubagentsTrack", () => ({ SubagentsTrack: "SubagentsTrack" }));
vi.mock("../client/chat/NativeSubagentsBar", () => ({ NativeSubagentsBar: "NativeSubagentsBar" }));
vi.mock("../client/chat/Bookmarks", () => ({
  BookmarksSheet: "BookmarksSheet",
  useMessageBookmarks: () => ({ ready: false, savedRows: new Set(), bookmarks: [], change: vi.fn() }),
}));
vi.mock("../client/chat/composer/storage", () => ({ useDeviceStorage: () => device }));
vi.mock("../client/keyboard", () => ({ useKeyboardHeight: () => ({ height: 0, open: false }), homeIndicatorInset: () => 0 }));
vi.mock("../client/useSurfaceVisibility", () => ({ useSurfaceVisibility: () => ({ visible: env.visible, isVisible: () => env.visible }) }));
vi.mock("../client/typography", () => ({ useTypeScale: () => 0, ui: (size: number) => size }));
vi.mock("../client/ui/Menu", () => ({
  MenuProvider: "MenuProvider",
  measureAnchor: async () => null,
  useMenu: () => ({ open: vi.fn() }),
}));
vi.mock("../client/ui/Columns", () => ({ ResizeHandle: "ResizeHandle", SlideOver: "SlideOver" }));
vi.mock("../client/BotSidebar", () => ({ BotSidebar: "BotSidebar" }));
vi.mock("../client/panel/BotPanel", () => ({ BotPanel: "BotPanel", botSectionTitle: () => null }));
vi.mock("../client/library/LibraryView", () => ({ LibraryView: "LibraryView" }));
vi.mock("../client/teams/TeamMap", () => ({ TeamMap: "TeamMap" }));
vi.mock("../client/teams/TeamTabs", () => ({ TeamTabsRow: "TeamTabsRow", TeamTabSwitcher: "TeamTabSwitcher" }));
vi.mock("../client/Avatar", () => ({ Avatar: "Avatar", AvatarTheme: "AvatarTheme", PixelSprite: "PixelSprite" }));
vi.mock("react-native", async () => {
  const React = await import("react");
  const Pressable = ({ children, style, ...rest }: Record<string, unknown>) =>
    React.createElement("Pressable", { ...rest, style: typeof style === "function" ? style({ pressed: false }) : style }, children as React.ReactNode);
  return {
    PanResponder: { create: () => ({ panHandlers: {} }) },
    Alert: { alert: vi.fn() },
    Dimensions: { get: () => ({ width: 1000 }) },
    Platform: { OS: "web", select: (map: Record<string, unknown>) => map.web ?? map.default },
    Pressable,
    Text: "Text",
    View: "View",
  };
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** An `<a href>` rendered in the custom chat; `text` stands for the text node inside it. */
function customLink(href: string, text: unknown = null): FileLinkNode {
  const anchor: FileLinkNode & { contains(node: unknown): boolean } = {
    getAttribute: () => href,
    closest: (selector) => (selector === "a[href]" || selector === `[data-testid="${CUSTOM_CHAT_TEST_ID}"]` ? anchor : null),
    contains: (node) => node !== null && node === text,
  };
  return anchor;
}

function clickEvent(target: FileLinkNode, overrides: Partial<FileLinkEvent> = {}) {
  return { target, preventDefault: vi.fn(), stopPropagation: vi.fn(), button: 0, isTrusted: true, pointerType: "mouse", ...overrides };
}

type SetupOptions = {
  ctx?: ActiveChatFileContext | null;
  canPreview?: boolean;
  layout?: boolean;
  touchFirst?: boolean;
  selection?: boolean;
};

function setup(options: SetupOptions = {}) {
  const ctx = options.ctx === undefined ? { workspaceId: "ws-1", cwd: "/Users/alice/project", serverId: "srv-1" } : options.ctx;
  const onPreview = vi.fn<(link: ParsedFileLink) => void>();
  const open = vi.fn();
  const openWorkspace = vi.fn();
  const toastError = vi.fn();
  const handlers = createCustomChatLinkHandlers({
    getPane: () => ({ contains: () => true }),
    getContext: () => ctx,
    getActions: () => ({
      getLayout: () => (options.layout === false ? null : { open }),
      openWorkspace,
      toast: { error: toastError },
      cannotOpen: "Can't open this file here",
    }),
    getPreview: () => (options.canPreview === false ? null : onPreview),
    touchFirst: () => options.touchFirst ?? false,
    selectionEndsOn: () => options.selection ?? false,
  });
  const click = (href: string, overrides: Partial<FileLinkEvent> = {}) => {
    const event = clickEvent(customLink(href), overrides);
    handlers.onClick(event);
    return event;
  };
  return { handlers, click, onPreview, open, openWorkspace, toastError };
}

describe("custom chat file links with a preview entry", () => {
  it.each([
    ["docs/report.md", "/Users/alice/project/docs/report.md"],
    ["./docs/report.md", "/Users/alice/project/docs/report.md"],
    ["/Users/alice/project/docs/report.md", "/Users/alice/project/docs/report.md"],
    ["file:///Users/alice/project/docs/report.md", "/Users/alice/project/docs/report.md"],
  ])("previews the workspace file %s by its absolute path", (href, path) => {
    const { click, onPreview, open, openWorkspace } = setup();
    const event = click(href);
    expect(onPreview.mock.calls).toEqual([[{ path }]]);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(event.stopPropagation).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    expect(openWorkspace).not.toHaveBeenCalled();
  });

  it.each([
    ["/Users/alice/other/page.html", "/Users/alice/other/page.html"],
    ["file:///tmp/notes.md", "/tmp/notes.md"],
  ])("previews %s outside the workspace", (href, path) => {
    const { click, onPreview, open } = setup();
    click(href);
    expect(onPreview.mock.calls).toEqual([[{ path }]]);
    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    ["src/a.ts:12", { path: "/Users/alice/project/src/a.ts", lineStart: 12 }],
    ["src/a.ts#L4-L9", { path: "/Users/alice/project/src/a.ts", lineStart: 4, lineEnd: 9 }],
    ["file:///Users/alice/other/main.ts#L3", { path: "/Users/alice/other/main.ts", lineStart: 3 }],
  ])("previews %s with its lines", (href, link) => {
    const { click, onPreview } = setup();
    click(href);
    expect(onPreview.mock.calls).toEqual([[link]]);
  });

  it.each([
    ["/Users/alice/project/", "docs/a.md", "/Users/alice/project/docs/a.md"],
    ["C:\\work\\project\\", "docs\\a.md", "C:\\work\\project/docs/a.md"],
  ])("joins a relative link to the chat folder %s with one separator", (cwd, href, path) => {
    const { click, onPreview } = setup({ ctx: { workspaceId: "ws-1", cwd, serverId: "srv-1" } });
    click(href);
    expect(onPreview.mock.calls).toEqual([[{ path }]]);
  });

  it("previews from the keyboard, and in an app without the workspace layout API", () => {
    const keyboard = setup();
    keyboard.click("a.md", { pointerType: "" });
    expect(keyboard.onPreview).toHaveBeenCalledTimes(1);
    const oldApp = setup({ layout: false });
    oldApp.click("a.md");
    expect(oldApp.onPreview).toHaveBeenCalledTimes(1);
    expect(oldApp.toastError).not.toHaveBeenCalled();
  });

  it.each<[string, SetupOptions, Partial<FileLinkEvent>]>([
    ["a Cmd click", {}, { metaKey: true }],
    ["a Ctrl click", {}, { ctrlKey: true }],
    ["a touch tap", {}, { pointerType: "touch" }],
    ["a pen tap", {}, { pointerType: "pen" }],
    ["a click on a touch-first device", { touchFirst: true }, {}],
    ["a selection released on the link", { selection: true }, {}],
    ["a click in a chat that can't preview", { canPreview: false }, {}],
  ])("opens the file in the workspace for %s", (_name, options, overrides) => {
    const { click, onPreview, open, openWorkspace } = setup(options);
    click("src/a.ts:3", overrides);
    expect(onPreview).not.toHaveBeenCalled();
    expect(open.mock.calls).toEqual([[{ panelId: "paseo/file", params: { path: "src/a.ts", lineStart: 3 } }]]);
    expect(openWorkspace).toHaveBeenCalledWith({ workspaceId: "ws-1", serverId: "srv-1" });
  });

  it.each<[string, Partial<FileLinkEvent>]>([
    ["Shift", { shiftKey: true }],
    ["Alt", { altKey: true }],
    ["a middle click", { button: 1 }],
    ["an untrusted click", { isTrusted: false }],
    ["an already handled click", { defaultPrevented: true }],
  ])("does nothing for %s", (_name, overrides) => {
    const { click, onPreview, open, toastError } = setup();
    const event = click("src/a.ts", overrides);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(onPreview).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it.each([
    ["docs/", { reveal: "docs" }],
    [".", {}],
  ])("shows the folder link %s in the workspace", (href, params) => {
    const { click, onPreview, open } = setup();
    click(href);
    expect(onPreview).not.toHaveBeenCalled();
    expect(open.mock.calls).toEqual([[{ panelId: "paseo/files", params }]]);
  });

  it("toasts for a folder outside the workspace and for a remote host", () => {
    for (const [options, href] of [[{}, "file:///etc/"], [{ ctx: null }, "file:///Users/alice/project/a.md"]] as const) {
      const { click, onPreview, open, toastError } = setup(options);
      click(href);
      expect(onPreview, href).not.toHaveBeenCalled();
      expect(open, href).not.toHaveBeenCalled();
      expect(toastError, href).toHaveBeenCalledWith("Can't open this file here");
    }
  });

  it.each(["https://example.com/report.md", "mailto:alice@example.com", "#section", "/settings"])("leaves the link %s alone", (href) => {
    const { click, onPreview, open } = setup();
    const event = click(href);
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(event.stopPropagation).not.toHaveBeenCalled();
    expect(onPreview).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("only blocks auxclick and dragstart, without previewing", () => {
    const { handlers, onPreview } = setup();
    const event = clickEvent(customLink("a.md"));
    handlers.blockDefault(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(onPreview).not.toHaveBeenCalled();
  });
});

describe("the previewed path on the server", () => {
  let home: string;
  beforeAll(async () => {
    home = await mkdtemp(join(tmpdir(), "bots-custom-preview-"));
    await mkdir(join(home, "project", "docs"), { recursive: true });
    await mkdir(join(home, "other"));
    await writeFile(join(home, "project", "docs", "report.md"), "# inside");
    await writeFile(join(home, "other", "notes.md"), "# outside");
  });
  afterAll(async () => {
    await rm(home, { recursive: true, force: true });
  });

  it("reads the file each link names, and reopens it in the workspace by the same path", async () => {
    const workspace = join(home, "project");
    const cases = [
      { href: "docs/report.md", text: "# inside", workspacePath: "docs/report.md" },
      { href: "docs/report.md:1", text: "# inside", workspacePath: "docs/report.md" },
      { href: join(home, "other", "notes.md"), text: "# outside", workspacePath: join(home, "other", "notes.md") },
    ];
    for (const { href, text, workspacePath } of cases) {
      const { click, onPreview } = setup({ ctx: { workspaceId: "ws-1", cwd: workspace, serverId: "srv-1" } });
      click(href);
      const preview = await readChatFilePreview(onPreview.mock.calls[0]![0].path, { roots: [home], home, workspaceDirectory: workspace });
      expect(preview, href).toMatchObject({ kind: "markdown", text, workspacePath });
    }
  });
});

describe("custom chat preview in the Bots surface", () => {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  /** The page's text selection; `focusNode` is where the reader released it. */
  let selection: { text: string; focusNode: unknown } | null = null;
  const linkText = {};
  let root: ReactTestRenderer | undefined;
  let revision = 0;

  beforeEach(() => {
    Object.assign(env, { isLocal: true, visible: true, touchScreen: false, hover: true, mounts: { stream: 0, composer: 0 } });
    env.toastError.mockClear();
    env.layoutOpen.mockClear();
    selection = null;
    vi.stubGlobal("document", {
      addEventListener: (type: string, fn: (event: unknown) => void) => listeners.set(type, (listeners.get(type) ?? new Set()).add(fn)),
      removeEventListener: (type: string, fn: (event: unknown) => void) => listeners.get(type)?.delete(fn),
    });
    vi.stubGlobal("getSelection", () => ({ isCollapsed: !selection, toString: () => selection?.text ?? "", focusNode: selection?.focusNode ?? null }));
  });
  afterEach(async () => {
    if (root) await act(async () => root!.unmount());
    root = undefined;
    listeners.clear();
    vi.unstubAllGlobals();
  });

  async function mount({ compact = false, nativeChat = false }: { compact?: boolean; nativeChat?: boolean } = {}) {
    const items: DeviceStorageValues["items"] = { "@paseo-bots:native-chat": { value: String(nativeChat), updatedAt: Date.now() } };
    device.update({ status: "ready", revision: String(++revision), values: { items }, save: async () => true, reload: async () => {} });
    const openWorkspace = vi.fn();
    const props = {
      theme: { colors: { surface0: "#181B1A", surface1: "#1E2120", surface2: "#272A29", foreground: "#fafafa", foregroundMuted: "#A1A5A4", border: "#333", accent: "#20744A" } },
      host: { id: "local", label: "Local" }, layout: { compact, platform: "web" },
      params: { botId: bot.id, chatId: "existing" },
      navigation: { openAgent: vi.fn(), openWorkspace },
    } as unknown as PluginScreenProps;
    const element = () => <BotsSurface {...props} />;
    await act(async () => { root = create(element(), { createNodeMock: () => ({ contains: () => true }) }); });
    const tree = () => root!.root;
    const resize = async (width: number) => {
      // The surface's own View comes first; the chat's split container is the one with a flexDirection.
      const views = tree().findAll((node) => (node.type as string) === "View" && !!node.props.onLayout);
      await act(async () => {
        for (const view of compact ? views.slice(-1) : [views[0]!, views.at(-1)!]) view.props.onLayout({ nativeEvent: { layout: { width } } });
      });
    };
    if (!compact) await resize(1000);
    const click = async (href: string, overrides: Partial<FileLinkEvent> = {}) => {
      const event = clickEvent(customLink(href, linkText), overrides);
      await act(async () => { for (const listener of listeners.get("click") ?? []) listener(event); });
    };
    const clickNative = async (path: string) => {
      const link = {
        getAttribute: (name: string) => (name === LINK_HREF_ATTRIBUTE ? `file:${path}` : null),
        closest: (selector: string) => (selector === `[${LINK_HREF_ATTRIBUTE}]` || selector === `[data-testid="${NATIVE_CHAT_TEST_ID}"]` ? link : null),
      };
      const event = clickEvent(link as unknown as FileLinkNode);
      await act(async () => { for (const listener of listeners.get("click") ?? []) listener(event); });
    };
    const panes = () => tree().findAll((node) => (node.type as string) === "FilePreviewPane");
    const rerender = async () => { await act(async () => root!.update(element())); };
    return { tree, resize, click, clickNative, panes, rerender, openWorkspace };
  }

  it("previews beside the chat, or under it when narrow, without remounting the stream or composer", async () => {
    const { tree, resize, click, panes } = await mount();
    expect(env.mounts).toEqual({ stream: 1, composer: 1 });
    await click("docs/report.md");
    expect(panes().map((pane) => [pane.props.target.path, pane.props.target.agentId, pane.props.placement])).toEqual([["/work/docs/report.md", "existing", "side"]]);
    await click("/tmp/notes.md");
    expect(panes().map((pane) => pane.props.target.path)).toEqual(["/tmp/notes.md"]);
    await resize(700);
    expect(panes()[0]!.props.placement).toBe("bottom");
    await resize(1000);
    expect(panes()[0]!.props.placement).toBe("side");
    await act(async () => panes()[0]!.props.onClose());
    expect(panes()).toHaveLength(0);
    expect(tree().findAll((node) => (node.type as string) === "ChatStream")).toHaveLength(1);
    expect(env.mounts).toEqual({ stream: 1, composer: 1 });
  });

  it("keeps the preview outside the custom chat, so its own links are not taken for chat links", async () => {
    const { tree, click } = await mount();
    await click("docs/report.md");
    const chat = tree().find((node) => (node.type as string) === "View" && node.props.testID === CUSTOM_CHAT_TEST_ID);
    expect(chat.findAll((node) => (node.type as string) === "Composer")).toHaveLength(1);
    expect(chat.findAll((node) => (node.type as string) === "FilePreviewPane")).toHaveLength(0);
  });

  it("opens the previewed file in the workspace from the pane", async () => {
    const { click, panes, openWorkspace } = await mount();
    await click("docs/report.md:7");
    expect(env.layoutOpen).not.toHaveBeenCalled();
    act(() => panes()[0]!.props.onOpenInWorkspace({ path: "docs/report.md", lineStart: 7 }));
    expect(env.layoutOpen.mock.calls).toEqual([[{ panelId: "paseo/file", params: { path: "docs/report.md", lineStart: 7 } }, { placement: { type: "beside" } }]]);
    expect(openWorkspace).toHaveBeenCalledWith({ workspaceId: "ws-1", serverId: "local" });
  });

  it("stays open on a narrow screen, under the chat, while the settings panel covers it", async () => {
    const { tree, click, panes } = await mount({ compact: true });
    await click("docs/report.md");
    expect(panes()[0]!.props.placement).toBe("bottom");
    await act(async () => tree().findByProps({ accessibilityLabel: "Show bot settings" }).props.onPress());
    expect(tree().findAll((node) => (node.type as string) === "BotPanel")).toHaveLength(1);
    expect(panes()).toHaveLength(1);
    expect(env.mounts).toEqual({ stream: 1, composer: 1 });
  });

  it("closes when the conversation changes", async () => {
    const { tree, click, panes } = await mount();
    await click("docs/report.md");
    await act(async () => tree().findByType("BotSidebar" as never).props.onSelect({ botId: bot.id, chatId: "another" }));
    expect(panes()).toHaveLength(0);
    await click("docs/other.md");
    expect(panes()[0]!.props.target.agentId).toBe("another");
  });

  it("closes when the chat switches to Paseo's own and stays closed on the way back", async () => {
    const { tree, click, clickNative, panes } = await mount();
    await click("docs/report.md");
    await act(async () => tree().findByType("Composer" as never).props.onAttachNative());
    expect(tree().findByProps({ testID: NATIVE_CHAT_TEST_ID })).toBeTruthy();
    expect(panes()).toHaveLength(0);
    await clickNative("/work/native.md");
    expect(panes().map((pane) => pane.props.target.path)).toEqual(["/work/native.md"]);
    await act(async () => tree().findByProps({ accessibilityLabel: "Back to Bots chat" }).props.onPress());
    expect(panes()).toHaveLength(0);
    await click("docs/report.md");
    expect(panes()).toHaveLength(1);
  });

  it("still closes a native chat preview when the surface is hidden", async () => {
    const { clickNative, panes, rerender } = await mount({ nativeChat: true });
    await clickNative("/work/native.md");
    expect(panes()).toHaveLength(1);
    env.visible = false;
    await rerender();
    env.visible = true;
    await rerender();
    expect(panes()).toHaveLength(0);
  });

  it("previews when older selected text is still on the page", async () => {
    const { click, panes } = await mount();
    selection = { text: "copied earlier", focusNode: {} };
    await click("docs/report.md");
    expect(panes()).toHaveLength(1);
    expect(env.layoutOpen).not.toHaveBeenCalled();
  });

  it("opens in the workspace when a selection is released on the link", async () => {
    const { click, panes } = await mount();
    selection = { text: "report", focusNode: linkText };
    await click("docs/report.md");
    expect(panes()).toHaveLength(0);
    expect(env.layoutOpen.mock.calls).toEqual([[{ panelId: "paseo/file", params: { path: "docs/report.md" } }]]);
  });

  it("opens in the workspace on a touch-first device", async () => {
    env.touchScreen = true;
    env.hover = false;
    const { click, panes } = await mount();
    await click("docs/report.md");
    expect(panes()).toHaveLength(0);
    expect(env.layoutOpen).toHaveBeenCalledTimes(1);
  });

  it("previews nothing for a bot on a remote host", async () => {
    env.isLocal = false;
    const { click, panes } = await mount();
    await click("file:///work/docs/report.md");
    expect(panes()).toHaveLength(0);
    expect(env.toastError).toHaveBeenCalledTimes(1);
  });
});
