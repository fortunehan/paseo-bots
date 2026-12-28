import { describe, expect, it, vi } from "vitest";
import {
  createCustomChatLinkHandlers,
  createNativeChatLinkHandler,
  CUSTOM_CHAT_TEST_ID,
  LINK_HREF_ATTRIBUTE,
  NATIVE_CHAT_TEST_ID,
  type ActiveChatFileContext,
  type FileLinkEvent,
  type FileLinkNode,
  type NativeLinkEvent,
  type NativeLinkNode,
  type WorkspaceLayoutHandle,
} from "../client/file-link-click";

type StubNode = FileLinkNode & {
  tag?: string;
  href?: string | null;
  testId?: string;
  parent?: StubNode | null;
};

function makeNode(opts: { tag?: string; href?: string | null; testId?: string; parent?: StubNode | null }): StubNode {
  const node: StubNode = {
    tag: opts.tag,
    href: opts.href ?? null,
    testId: opts.testId,
    parent: opts.parent ?? null,
    getAttribute(name) {
      return name === "href" ? node.href ?? null : null;
    },
    closest(selector) {
      let current: StubNode | null | undefined = node;
      while (current) {
        if (selector === "a[href]" && current.tag === "a" && current.href !== null) return current;
        const match = /^\[data-testid="([^"]+)"\]$/.exec(selector);
        if (match && current.testId === match[1]) return current;
        current = current.parent;
      }
      return null;
    },
  };
  return node;
}

function makeEvent(target: FileLinkNode | null, overrides: Partial<FileLinkEvent> = {}) {
  const preventDefault = vi.fn();
  const stopPropagation = vi.fn();
  const event: FileLinkEvent = {
    target,
    preventDefault,
    stopPropagation,
    button: 0,
    isTrusted: true,
    ...overrides,
  };
  return { event, preventDefault, stopPropagation };
}

function setup(options: {
  ctx?: ActiveChatFileContext | null;
  layout?: WorkspaceLayoutHandle | null;
} = {}) {
  const ctx: ActiveChatFileContext | null = options.ctx === undefined
    ? { workspaceId: "ws-1", cwd: "/Users/alice/project", serverId: "srv-1" }
    : options.ctx;
  const open = vi.fn();
  const show = vi.fn();
  const layout: WorkspaceLayoutHandle | null = options.layout === undefined
    ? { open, explorer: { show } }
    : options.layout;
  const openWorkspace = vi.fn();
  const toastError = vi.fn();
  const paneNodes = new Set<unknown>();
  const pane = { contains: (node: unknown) => paneNodes.has(node) };

  const handlers = createCustomChatLinkHandlers({
    getPane: () => pane,
    getContext: () => ctx,
    getActions: () => ({
      getLayout: () => layout,
      openWorkspace,
      toast: { error: toastError },
      cannotOpen: "Can't open this file here",
    }),
  });

  const addInContainer = (testId: string | undefined, href: string) => {
    const container = makeNode({ testId });
    const anchor = makeNode({ tag: "a", href, parent: container });
    const text = makeNode({ parent: anchor });
    paneNodes.add(anchor);
    paneNodes.add(text);
    return { container, anchor, text };
  };

  return { handlers, open, show, openWorkspace, toastError, addInContainer };
}

describe("createCustomChatLinkHandlers", () => {
  it("never intercepts links inside native AgentChat", () => {
    const { handlers, open, toastError, addInContainer } = setup({ ctx: null });
    const inWorkspace = addInContainer(NATIVE_CHAT_TEST_ID, "file:///Users/alice/project/src/a.ts");
    const outsideWorkspace = addInContainer(NATIVE_CHAT_TEST_ID, "file:///etc/hosts");

    for (const target of [inWorkspace.text, outsideWorkspace.anchor]) {
      const click = makeEvent(target);
      handlers.onClick(click.event);
      expect(click.preventDefault).not.toHaveBeenCalled();
      expect(click.stopPropagation).not.toHaveBeenCalled();

      const aux = makeEvent(target);
      handlers.blockDefault(aux.event);
      expect(aux.preventDefault).not.toHaveBeenCalled();
      expect(aux.stopPropagation).not.toHaveBeenCalled();
    }
    expect(open).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("ignores links outside bots-custom-chat (sidebar/settings/library/TeamMap)", () => {
    const { handlers, open, toastError, addInContainer } = setup();
    const fileLink = addInContainer("bots-sidebar", "file:///Users/alice/project/src/a.ts");
    const relLink = addInContainer(undefined, "src/a.ts");

    for (const target of [fileLink.anchor, relLink.anchor]) {
      const click = makeEvent(target);
      handlers.onClick(click.event);
      expect(click.preventDefault).not.toHaveBeenCalled();
      expect(click.stopPropagation).not.toHaveBeenCalled();
    }
    expect(open).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("opens in-workspace file://, relative, and absolute file links in paseo/file", () => {
    const { handlers, open, show, openWorkspace, toastError, addInContainer } = setup();
    const cases = [
      {
        href: "file:///Users/alice/project/src/router.ts#L9-L17",
        params: { path: "src/router.ts", lineStart: 9, lineEnd: 17 },
      },
      {
        href: "./src/router.ts:12",
        params: { path: "src/router.ts", lineStart: 12 },
      },
      {
        href: "/Users/alice/project/README.md#usage",
        params: { path: "README.md" },
      },
    ];

    for (const testCase of cases) {
      const { text } = addInContainer(CUSTOM_CHAT_TEST_ID, testCase.href);
      const click = makeEvent(text);
      handlers.onClick(click.event);
      expect(click.preventDefault).toHaveBeenCalledTimes(1);
      expect(click.stopPropagation).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenLastCalledWith({ panelId: "paseo/file", params: testCase.params });
      expect(openWorkspace).toHaveBeenLastCalledWith({ workspaceId: "ws-1", serverId: "srv-1" });
    }
    expect(show).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("opens in-workspace directory links in paseo/files and shows the explorer", () => {
    const { handlers, open, show, openWorkspace, toastError, addInContainer } = setup();
    const cases = [
      { href: "file:///Users/alice/project/docs/", params: { reveal: "docs" } },
      { href: "docs/", params: { reveal: "docs" } },
      { href: ".", params: {} },
    ];

    for (const testCase of cases) {
      const { anchor } = addInContainer(CUSTOM_CHAT_TEST_ID, testCase.href);
      const click = makeEvent(anchor);
      handlers.onClick(click.event);
      expect(click.preventDefault).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenLastCalledWith({ panelId: "paseo/files", params: testCase.params });
      expect(openWorkspace).toHaveBeenLastCalledWith({ workspaceId: "ws-1", serverId: "srv-1" });
    }
    expect(show).toHaveBeenCalledTimes(3);
    expect(toastError).not.toHaveBeenCalled();
  });

  it("leaves external links, anchors, and Paseo web internal routes untouched", () => {
    const { handlers, open, toastError, addInContainer } = setup();
    const untouched = [
      "https://example.com",
      "mailto:alice@example.com",
      "paseo://h/local/agent/123",
      "#section",
      "/h/local/agent/123",
      "/settings",
    ];

    for (const href of untouched) {
      const { anchor } = addInContainer(CUSTOM_CHAT_TEST_ID, href);
      const click = makeEvent(anchor);
      handlers.onClick(click.event);
      expect(click.preventDefault, href).not.toHaveBeenCalled();
      expect(click.stopPropagation, href).not.toHaveBeenCalled();

      const drag = makeEvent(anchor);
      handlers.blockDefault(drag.event);
      expect(drag.preventDefault, href).not.toHaveBeenCalled();
    }
    expect(open).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();
  });

  it("opens files outside the workspace by absolute path (#111)", () => {
    const { handlers, open, openWorkspace, toastError, addInContainer } = setup();
    const cases = [
      { href: "file:///etc/hosts", params: { path: "/etc/hosts" } },
      { href: "/Users/alice/other/out/clip.mp4", params: { path: "/Users/alice/other/out/clip.mp4" } },
      { href: "/Users/alice/other/src/main.ts:12", params: { path: "/Users/alice/other/src/main.ts", lineStart: 12 } },
    ];
    for (const testCase of cases) {
      const click = makeEvent(addInContainer(CUSTOM_CHAT_TEST_ID, testCase.href).anchor);
      handlers.onClick(click.event);
      expect(click.preventDefault, testCase.href).toHaveBeenCalledTimes(1);
      expect(open).toHaveBeenLastCalledWith({ panelId: "paseo/file", params: testCase.params });
      expect(openWorkspace).toHaveBeenLastCalledWith({ workspaceId: "ws-1", serverId: "srv-1" });
    }
    expect(toastError).not.toHaveBeenCalled();
  });

  it("cancels and toasts for outside-workspace folders, remote-host file://, or missing workspaceLayout", () => {
    const outside = setup();
    const outsideClick = makeEvent(outside.addInContainer(CUSTOM_CHAT_TEST_ID, "file:///etc/").anchor);
    outside.handlers.onClick(outsideClick.event);
    expect(outsideClick.preventDefault).toHaveBeenCalledTimes(1);
    expect(outside.open).not.toHaveBeenCalled();
    expect(outside.toastError).toHaveBeenCalledWith("Can't open this file here");

    const remote = setup({ ctx: null });
    const remoteClick = makeEvent(remote.addInContainer(CUSTOM_CHAT_TEST_ID, "file:///Users/alice/project/a.ts").anchor);
    remote.handlers.onClick(remoteClick.event);
    expect(remoteClick.preventDefault).toHaveBeenCalledTimes(1);
    expect(remote.open).not.toHaveBeenCalled();
    expect(remote.toastError).toHaveBeenCalledWith("Can't open this file here");

    const oldApp = setup({ layout: null });
    const oldClick = makeEvent(oldApp.addInContainer(CUSTOM_CHAT_TEST_ID, "src/a.ts").anchor);
    oldApp.handlers.onClick(oldClick.event);
    expect(oldClick.preventDefault).toHaveBeenCalledTimes(1);
    expect(oldApp.open).not.toHaveBeenCalled();
    expect(oldApp.toastError).toHaveBeenCalledWith("Can't open this file here");
  });

  it("ignores modifier, non-primary, untrusted, and already-prevented clicks while still blocking auxclick/dragstart", () => {
    const { handlers, open, toastError, addInContainer } = setup();
    const { anchor } = addInContainer(CUSTOM_CHAT_TEST_ID, "file:///Users/alice/project/src/a.ts");

    for (const overrides of [
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
      { isTrusted: false },
      { defaultPrevented: true },
    ]) {
      const click = makeEvent(anchor, overrides);
      handlers.onClick(click.event);
      expect(click.preventDefault).toHaveBeenCalledTimes(1);
      expect(click.stopPropagation).toHaveBeenCalledTimes(1);
    }
    expect(open).not.toHaveBeenCalled();
    expect(toastError).not.toHaveBeenCalled();

    const rel = addInContainer(CUSTOM_CHAT_TEST_ID, "src/a.ts").anchor;
    const aux = makeEvent(rel);
    handlers.blockDefault(aux.event);
    expect(aux.preventDefault).toHaveBeenCalledTimes(1);
    expect(aux.stopPropagation).toHaveBeenCalledTimes(1);
  });
});

type DomStub = NativeLinkNode & { attrs: Record<string, string>; parent: DomStub | null };

/** A minimal element: attributes and `closest` for `[attr]` and `[data-testid="..."]` selectors. */
function element(attrs: Record<string, string>, parent: DomStub | null = null): DomStub {
  const node: DomStub = {
    attrs,
    parent,
    getAttribute: (name) => node.attrs[name] ?? null,
    closest(selector) {
      const testId = /^\[data-testid="([^"]+)"\]$/.exec(selector);
      const attr = /^\[([a-z-]+)\]$/.exec(selector);
      for (let current: DomStub | null = node; current; current = current.parent) {
        if (testId && current.attrs["data-testid"] === testId[1]) return current;
        if (attr && attr[1]! in current.attrs) return current;
      }
      return null;
    },
  };
  return node;
}

/** A better-paseo link as React Native Web renders it: a span with the target, and the label span inside it. */
function chatLink(containerTestId: string | null, href: string) {
  const container = element(containerTestId ? { "data-testid": containerTestId } : {});
  const link = element({ [LINK_HREF_ATTRIBUTE]: href, "data-bclinkarrow": "" }, element({}, container));
  return element({ "data-bclabel": "" }, link);
}

function nativeSetup(options: { canPreview?: boolean; touchFirst?: boolean; selection?: boolean; pane?: { contains(node: unknown): boolean } | null } = {}) {
  const onPreview = vi.fn();
  const handler = createNativeChatLinkHandler({
    getPane: () => (options.pane === undefined ? { contains: () => true } : options.pane),
    canPreview: () => options.canPreview ?? true,
    onPreview,
    touchFirst: () => options.touchFirst ?? false,
    hasSelection: () => options.selection ?? false,
  });
  const click = (target: NativeLinkNode | null, overrides: Partial<NativeLinkEvent> = {}) => {
    const event = { target, preventDefault: vi.fn(), stopPropagation: vi.fn(), stopImmediatePropagation: vi.fn(), button: 0, isTrusted: true, pointerType: "mouse", ...overrides };
    handler(event);
    return event;
  };
  return { onPreview, click };
}

describe("createNativeChatLinkHandler", () => {
  it("previews a local file link in the native chat instead of letting better-paseo open it", () => {
    const { onPreview, click } = nativeSetup();
    for (const [href, path] of [
      ["file:/Users/alice/project/drafts/report.md", "/Users/alice/project/drafts/report.md"],
      ["file:/Users/alice/other/page.html", "/Users/alice/other/page.html"],
      ["file:C:/Users/alice/notes.md", "C:/Users/alice/notes.md"],
    ] as const) {
      const event = click(chatLink(NATIVE_CHAT_TEST_ID, href));
      expect(event.preventDefault, href).toHaveBeenCalledTimes(1);
      expect(event.stopPropagation, href).toHaveBeenCalledTimes(1);
      expect(event.stopImmediatePropagation, href).toHaveBeenCalledTimes(1);
      expect(onPreview).toHaveBeenLastCalledWith({ path });
    }
  });

  it("leaves web links, relative targets and links outside the native chat to their own handlers", () => {
    const { onPreview, click } = nativeSetup();
    for (const target of [
      chatLink(NATIVE_CHAT_TEST_ID, "https://example.com/report.md"),
      chatLink(NATIVE_CHAT_TEST_ID, "mailto:alice@example.com"),
      chatLink(NATIVE_CHAT_TEST_ID, "file:drafts/report.md"),
      chatLink(CUSTOM_CHAT_TEST_ID, "file:/Users/alice/project/drafts/report.md"),
      chatLink(null, "file:/Users/alice/project/drafts/report.md"),
      element({ "data-bcpathhover": "" }, element({ "data-testid": NATIVE_CHAT_TEST_ID })),
      null,
    ]) {
      const event = click(target);
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(event.stopPropagation).not.toHaveBeenCalled();
    }
    expect(onPreview).not.toHaveBeenCalled();
  });

  it("leaves Cmd/Ctrl/Shift/Alt, non-primary, touch, untrusted and already-handled clicks to better-paseo", () => {
    const { onPreview, click } = nativeSetup();
    const link = chatLink(NATIVE_CHAT_TEST_ID, "file:/Users/alice/project/drafts/report.md");
    for (const overrides of [
      { metaKey: true },
      { ctrlKey: true },
      { shiftKey: true },
      { altKey: true },
      { button: 1 },
      { pointerType: "touch" },
      { pointerType: "pen" },
      { isTrusted: false },
      { defaultPrevented: true },
    ]) {
      const event = click(link, overrides);
      expect(event.preventDefault, JSON.stringify(overrides)).not.toHaveBeenCalled();
      expect(event.stopPropagation, JSON.stringify(overrides)).not.toHaveBeenCalled();
    }
    expect(onPreview).not.toHaveBeenCalled();
  });

  it("leaves the click alone on touch-first devices, after a text selection, or when the chat can't preview here", () => {
    const link = chatLink(NATIVE_CHAT_TEST_ID, "file:/Users/alice/project/drafts/report.md");
    for (const options of [{ touchFirst: true }, { selection: true }, { canPreview: false }]) {
      const { onPreview, click } = nativeSetup(options);
      const event = click(link);
      expect(event.preventDefault, JSON.stringify(options)).not.toHaveBeenCalled();
      expect(onPreview).not.toHaveBeenCalled();
    }
  });

  it("does not take over links in the custom chat, which keep opening in the workspace", () => {
    const native = nativeSetup();
    const custom = setup();
    const { anchor } = custom.addInContainer(CUSTOM_CHAT_TEST_ID, "file:///Users/alice/project/src/a.ts");
    const event = native.click(anchor as unknown as NativeLinkNode);
    expect(event.preventDefault).not.toHaveBeenCalled();
    const click = makeEvent(anchor);
    custom.handlers.onClick(click.event);
    expect(custom.open).toHaveBeenLastCalledWith({ panelId: "paseo/file", params: { path: "src/a.ts" } });
    expect(native.onPreview).not.toHaveBeenCalled();
  });
});

describe("native chat file links with line suffixes", () => {
  it("splits :12, #L12 and #L4-L8 off the path as better-paseo's fileLocation does", () => {
    const { onPreview, click } = nativeSetup();
    for (const [href, link] of [
      ["file:/ws/report.md:12", { path: "/ws/report.md", lineStart: 12 }],
      ["file:/ws/report.md:12:5", { path: "/ws/report.md", lineStart: 12 }],
      ["file:/ws/report.md#L12", { path: "/ws/report.md", lineStart: 12 }],
      ["file:/ws/page.html#L4-L8", { path: "/ws/page.html", lineStart: 4, lineEnd: 8 }],
      ["file:/ws/page.html#L4C2-L8C1", { path: "/ws/page.html", lineStart: 4, lineEnd: 8 }],
      ["file:/ws/main.ts:3-9", { path: "/ws/main.ts", lineStart: 3, lineEnd: 9 }],
    ] as const) {
      click(chatLink(NATIVE_CHAT_TEST_ID, href));
      expect(onPreview, href).toHaveBeenLastCalledWith(link);
    }
  });

  it("keeps colons and # that are part of the file name, and drops invalid lines", () => {
    const { onPreview, click } = nativeSetup();
    for (const [href, link] of [
      ["file:/ws/a:b.md", { path: "/ws/a:b.md" }],
      ["file:/ws/中文 报告#100%.md", { path: "/ws/中文 报告#100%.md" }],
      ["file:/ws/notes#intro.md", { path: "/ws/notes#intro.md" }],
      ["file:/ws/log:12.md", { path: "/ws/log:12.md" }],
      ["file:/ws/report.md:0", { path: "/ws/report.md" }],
      ["file:/ws/report.md#L9-L3", { path: "/ws/report.md" }],
    ] as const) {
      click(chatLink(NATIVE_CHAT_TEST_ID, href));
      expect(onPreview, href).toHaveBeenLastCalledWith(link);
    }
  });
});

describe("native chat links with two Bots surfaces", () => {
  it("lets only the surface whose pane holds the link preview it", () => {
    const linkA = chatLink(NATIVE_CHAT_TEST_ID, "file:/ws/A.md");
    const linkB = chatLink(NATIVE_CHAT_TEST_ID, "file:/ws/B.md");
    const paneOf = (...links: NativeLinkNode[]) => ({ contains: (node: unknown) => links.includes(node as NativeLinkNode) });
    const a = nativeSetup({ pane: paneOf(linkA) });
    const b = nativeSetup({ pane: paneOf(linkB) });
    // Both listeners see every click on the document, A's first.
    for (const target of [linkB, linkA]) {
      const event = a.click(target);
      if (!vi.mocked(event.preventDefault).mock.calls.length) b.click(target);
    }
    expect(a.onPreview.mock.calls).toEqual([[{ path: "/ws/A.md" }]]);
    expect(b.onPreview.mock.calls).toEqual([[{ path: "/ws/B.md" }]]);
  });

  it("previews nothing while the surface has no pane", () => {
    const { onPreview, click } = nativeSetup({ pane: null });
    const event = click(chatLink(NATIVE_CHAT_TEST_ID, "file:/ws/A.md"));
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(onPreview).not.toHaveBeenCalled();
  });
});
