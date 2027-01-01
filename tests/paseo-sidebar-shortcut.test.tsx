import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { beforeEach, expect, it, vi } from "vitest";
import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { DEFAULT_BOT_LIST_UI } from "../shared/bot";
import { PaseoBotsSidebar } from "../client/PaseoSidebar";
import { runBotShortcut } from "../client/screen-navigation";

const state = vi.hoisted(() => ({ pinnedOpen: "bots", online: true, openExternalUrl: vi.fn() }));
vi.mock("@getpaseo/plugin/client", () => ({ openExternalUrl: state.openExternalUrl }));
vi.mock("@getpaseo/plugin/client/ui", () => ({ SidebarRow: "SidebarRow" }));
vi.mock("../client/Avatar", () => ({ Avatar: "Avatar" }));
vi.mock("../client/PinnedChatMenu", () => ({ PinnedChatMenu: "PinnedChatMenu", StatusCounts: "StatusCounts" }));
vi.mock("../client/native", () => ({ nativeTokens: () => ({ dark: true }) }));
vi.mock("../client/i18n", () => ({ useStrings: () => (key: string) => key }));
vi.mock("../client/i18n/nav", () => ({ navStrings: {} }));
vi.mock("../client/data", () => ({
  useBotHost: () => ({ online: state.online, key: "local" }),
  useBotChats: () => ({ data: [{ id: "older", updatedAt: "2026-01-01" }, { id: "newest", updatedAt: "2026-01-02" }] }),
  useChatInvalidation: vi.fn(),
}));
vi.mock("../client/useBotSettings", () => ({
  useBotSettings: () => ({ settings: { status: "ready", values: {
    bots: [{ id: "a", name: "Jiang" }],
    ui: { ...DEFAULT_BOT_LIST_UI, sidebarBots: ["a"], pinnedOpen: state.pinnedOpen },
  } } }),
}));

const inBots = { screenId: "bot-chat", params: { botId: "a", title: "Jiang", chatId: "newest" } };

beforeEach(() => state.openExternalUrl.mockClear());

it.each([
  { pinnedOpen: "paseo", online: true, url: "paseo://h/local/agent/newest" },
  { pinnedOpen: "paseo", online: false, url: null },
  { pinnedOpen: "bots", online: true, url: null },
])("opens the latest chat from the shortcut (open in $pinnedOpen, online: $online)", async ({ pinnedOpen, online, url }) => {
  Object.assign(state, { pinnedOpen, online });
  const openScreen = vi.fn();
  const openPopover = vi.fn();
  const props = {
    host: { id: "local", label: "Local" }, theme: { colors: {} }, currentScreen: null, openScreen, openPopover,
  } as unknown as PluginSidebarItemProps;
  let tree!: ReactTestRenderer;
  await act(() => { tree = create(<PaseoBotsSidebar {...props} />); });

  runBotShortcut(openScreen);

  expect(state.openExternalUrl.mock.calls).toEqual(url ? [[url]] : []);
  expect(openScreen.mock.calls).toEqual(url ? [] : [[inBots]]);
  expect(openPopover).not.toHaveBeenCalled();
  await act(() => tree.unmount());
});
