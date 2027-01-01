import { isFileProtocolHref, parseChatFileLink, splitFileLocation, type ParsedChatFileLink, type ParsedFileLink } from "../shared/file-link";

export const CUSTOM_CHAT_TEST_ID = "bots-custom-chat";
export const NATIVE_CHAT_TEST_ID = "bots-paseo-chat";

export type FileLinkNode = {
  getAttribute(name: "href"): string | null;
  closest?(selector: string): FileLinkNode | null;
  parentElement?: FileLinkNode | null;
};

export type FileLinkEvent = {
  preventDefault(): void;
  stopPropagation(): void;
  isTrusted?: boolean;
  defaultPrevented?: boolean;
  button?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  pointerType?: string;
  target: FileLinkNode | null;
};

export type ActiveChatFileContext = {
  workspaceId: string;
  cwd: string;
  serverId: string;
};

export type WorkspaceLayoutHandle = {
  open(target: { panelId: string; params: Record<string, string | number | undefined> }): unknown;
  explorer?: { show?(): void };
};

export type FileLinkActions = {
  getLayout(workspaceId: string): WorkspaceLayoutHandle | null;
  openWorkspace?: (input: { workspaceId: string; serverId: string }) => void;
  toast: { error(message: string): void };
  cannotOpen: string;
  formatError?(error: unknown): string;
};

type CustomChatLinkMatch = {
  anchor: FileLinkNode;
  href: string;
  parsed: ParsedChatFileLink | null;
};

function findCustomChatLink(
  paneEl: { contains?: (node: unknown) => boolean } | null,
  target: FileLinkNode | null,
  ctx: ActiveChatFileContext | null,
): CustomChatLinkMatch | null {
  if (!paneEl?.contains?.(target)) return null;
  const anchor = (target?.closest ? target : target?.parentElement)?.closest?.("a[href]");
  if (!anchor) return null;
  if (anchor.closest?.(`[data-testid="${NATIVE_CHAT_TEST_ID}"]`)) return null;
  if (!anchor.closest?.(`[data-testid="${CUSTOM_CHAT_TEST_ID}"]`)) return null;
  const href = anchor.getAttribute("href") ?? "";
  if (isFileProtocolHref(href)) {
    return { anchor, href, parsed: ctx ? parseChatFileLink(href, ctx.cwd) : null };
  }
  const parsed = ctx ? parseChatFileLink(href, ctx.cwd) : null;
  return parsed ? { anchor, href, parsed } : null;
}

/** Chromium's click is a PointerEvent; a tap reports "touch". `touchFirst` covers devices without a mouse. */
function isTouchClick(event: { pointerType?: string }, touchFirst?: () => boolean): boolean {
  return event.pointerType === "touch" || event.pointerType === "pen" || !!touchFirst?.();
}

/**
 * Creates capture-phase DOM handlers for workspace links inside the custom Bots chat view only.
 * A plain click on a file previews it when `getPreview` gives a way to; every other click opens in the workspace.
 */
export function createCustomChatLinkHandlers(deps: {
  getPane(): unknown;
  getContext(): ActiveChatFileContext | null;
  getActions(): FileLinkActions;
  /** Previews a file inside the Bots page; null when the chat can't preview here. */
  getPreview?(): ((link: ParsedFileLink) => void) | null;
  touchFirst?(): boolean;
  /** True when the reader released a text selection on this link. */
  selectionEndsOn?(link: FileLinkNode): boolean;
}) {
  const matchEvent = (event: FileLinkEvent) =>
    findCustomChatLink(
      deps.getPane() as { contains?: (node: unknown) => boolean } | null,
      event.target,
      deps.getContext(),
    );

  const blockDefault = (event: FileLinkEvent) => {
    if (!matchEvent(event)) return;
    event.preventDefault();
    event.stopPropagation();
  };

  const onClick = (event: FileLinkEvent) => {
    const match = matchEvent(event);
    if (!match) return;
    const prevented = event.defaultPrevented === true;
    event.preventDefault();
    event.stopPropagation();
    if (prevented || event.isTrusted === false || (event.button !== undefined && event.button !== 0) || event.shiftKey || event.altKey) {
      return;
    }
    const ctx = deps.getContext();
    const { parsed } = match;
    if (ctx && (parsed?.kind === "file" || parsed?.kind === "outside-file")
      && !event.metaKey && !event.ctrlKey && !isTouchClick(event, deps.touchFirst) && !deps.selectionEndsOn?.(match.anchor)) {
      const preview = deps.getPreview?.();
      if (preview) {
        const { kind, path, ...lines } = parsed;
        // Workspace files are parsed relative to `cwd`, and the preview reads absolute paths only.
        preview({ path: kind === "file" ? `${ctx.cwd.replace(/[\\/]+$/, "")}/${path}` : path, ...lines });
        return;
      }
    }
    const { getLayout, openWorkspace, toast, cannotOpen, formatError } = deps.getActions();
    const layout = ctx && match.parsed && match.parsed.kind !== "unavailable" ? getLayout(ctx.workspaceId) : null;
    if (!ctx || !match.parsed || match.parsed.kind === "unavailable" || !layout) {
      toast.error(cannotOpen);
      return;
    }
    try {
      // A file outside the workspace opens by its absolute path, like a link in Paseo's own chat.
      if (match.parsed.kind === "file" || match.parsed.kind === "outside-file") {
        const { path, lineStart, lineEnd } = match.parsed;
        layout.open({
          panelId: "paseo/file",
          params: { path, ...(lineStart ? { lineStart } : {}), ...(lineEnd ? { lineEnd } : {}) },
        });
      } else {
        layout.open({
          panelId: "paseo/files",
          params: match.parsed.reveal ? { reveal: match.parsed.reveal } : {},
        });
        layout.explorer?.show?.();
      }
      openWorkspace?.({ workspaceId: ctx.workspaceId, serverId: ctx.serverId });
    } catch (error) {
      toast.error(formatError ? formatError(error) : (error instanceof Error ? error.message : String(error)));
    }
  };

  return { onClick, blockDefault };
}

/** better-paseo puts a chat link's target on its element: `file:<absolute path>` for a local file. */
export const LINK_HREF_ATTRIBUTE = "data-bclinkhref";

export type NativeLinkNode = {
  getAttribute(name: string): string | null;
  closest?(selector: string): NativeLinkNode | null;
  parentElement?: NativeLinkNode | null;
};

export type NativeLinkEvent = {
  preventDefault(): void;
  stopPropagation(): void;
  stopImmediatePropagation?(): void;
  isTrusted?: boolean;
  defaultPrevented?: boolean;
  button?: number;
  metaKey?: boolean;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  /** Chromium's click is a PointerEvent; a tap reports "touch". */
  pointerType?: string;
  target: NativeLinkNode | null;
};

/**
 * The local file a link in the native chat points at, or null for anything else (web links, other views).
 * A `:12`, `#L12` or `#L4-L8` suffix names lines, as better-paseo reads it.
 */
export function nativeChatFileLink(target: NativeLinkNode | null): ParsedFileLink | null {
  const start = target?.closest ? target : target?.parentElement;
  const link = start?.closest?.(`[${LINK_HREF_ATTRIBUTE}]`);
  if (!link?.closest?.(`[data-testid="${NATIVE_CHAT_TEST_ID}"]`)) return null;
  const href = link.getAttribute(LINK_HREF_ATTRIBUTE) ?? "";
  if (!href.startsWith("file:")) return null;
  const location = splitFileLocation(href.slice("file:".length));
  return location.path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(location.path) ? location : null;
}

/**
 * A capture-phase click handler that previews local file links in the native chat (`AgentChat`) inside the
 * Bots page, before better-paseo's own press handler opens them in the chat's background workspace. Only
 * clicks inside this surface's pane count, so two Bots surfaces never take each other's links. A modified,
 * non-primary or touch click, a click that ends a text selection, or a chat that can't be previewed here
 * (`canPreview` false) is left to better-paseo as before.
 */
export function createNativeChatLinkHandler(deps: {
  getPane(): unknown;
  canPreview(): boolean;
  onPreview(link: ParsedFileLink): void;
  touchFirst?(): boolean;
  hasSelection?(): boolean;
}) {
  return (event: NativeLinkEvent) => {
    if (event.defaultPrevented || event.isTrusted === false) return;
    if ((event.button !== undefined && event.button !== 0) || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (isTouchClick(event, deps.touchFirst)) return;
    const pane = deps.getPane() as { contains?: (node: unknown) => boolean } | null;
    if (!pane?.contains?.(event.target)) return;
    const link = nativeChatFileLink(event.target);
    if (!link || !deps.canPreview() || deps.hasSelection?.()) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation?.();
    deps.onPreview(link);
  };
}
