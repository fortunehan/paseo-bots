import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { expect, it, vi } from "vitest";
import type { PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { DEFAULT_BOT_LIST_UI } from "../shared/bot";
import { chatCounts, menuChats } from "../client/pinned-chat-model";
import { PaseoBotsSidebar } from "../client/PaseoSidebar";

const bot = { id: "a", name: "Jiang", title: "Owner" };
const chats = ["first", "second", "third"].map((id, i) => ({
  id, title: id, status: "idle", createdAt: `2026-01-0${i + 1}`, updatedAt: `2026-01-0${i + 1}`,
}));
const listUi = { ...DEFAULT_BOT_LIST_UI, sidebarBots: [bot.id], pinnedChats: [{ botId: bot.id, chatId: "first" }] };

const loop = vi.hoisted(() => vi.fn(() => ({ start: vi.fn(), stop: vi.fn() })));
vi.mock("react-native", () => ({
  View: "View", Text: "Text", Platform: { OS: "web", select: ({ web }: { web: string }) => web },
  Animated: { View: "AnimatedView", Value: class {}, timing: vi.fn(), sequence: vi.fn(), loop },
}));
vi.mock("@getpaseo/plugin/client/ui", () => ({ ScrollView: "ScrollView", SidebarRow: "SidebarRow" }));
vi.mock("../client/ui/Menu", () => ({ MenuEntries: "MenuEntries" }));
vi.mock("../client/ui/Tooltip", () => ({ tooltip: () => ({}) }));
vi.mock("../client/typography", () => ({ ui: (size: number) => size }));
vi.mock("../client/Avatar", () => ({ Avatar: "Avatar" }));
vi.mock("../client/BotSidebar", () => ({ ChatStatusSlot: "ChatStatusSlot", StatusRing: "StatusRing" }));
vi.mock("../client/data", () => ({
  useBotHost: () => ({ online: true, key: "local" }), useBotChats: () => ({ data: chats }), useChatInvalidation: vi.fn(),
}));
vi.mock("../client/useBotSettings", () => ({
  useBotSettings: () => ({ settings: { status: "ready", values: { bots: [bot], ui: listUi } } }),
}));

it("counts each chat once, including failed and waiting chats", () => {
  expect(chatCounts([
    { status: "running", pendingPermissions: [{}] }, { status: "error" },
    { status: "running", requiresAttention: true }, { status: "idle", waitingOn: 1 },
    { status: "idle", requiresAttention: true }, { status: "idle" },
  ])).toEqual({ needs_input: 2, running: 2, attention: 1, done: 1 });
  expect(chatCounts([])).toEqual({ needs_input: 0, running: 0, attention: 0, done: 0 });
});

it("keeps manual order below pins and ignores stale pins", () => {
  const rows = menuChats(chats, bot.id, { ...listUi, chatOrder: { a: ["second", "third"] },
    pinnedChats: [...listUi.pinnedChats, { botId: "a", chatId: "missing" }] });
  expect(rows.map(({ chat }) => chat.id)).toEqual(["first", "second", "third"]);
});

it.each([false, true])("opens the picker before navigating (compact: %s)", async (compact) => {
  const openScreen = vi.fn();
  const openPopover = vi.fn();
  const props = {
    host: { id: "local", label: "Local" }, layout: { compact, platform: "web" },
    theme: { colors: { surface0: "#101010", surface2: "#202020", foreground: "#eeeeee", border: "#333", foregroundMuted: "#aaa", accent: "#20744a" } },
    currentScreen: { screenId: "bot-chat", params: { botId: "a", chatId: "third" } }, openScreen, openPopover,
  } as unknown as PluginSidebarItemProps;
  let tree!: ReactTestRenderer;
  await act(() => { tree = create(<PaseoBotsSidebar {...props} />); });
  const row = tree.root.findByProps({ id: "bot-a" });
  const counts = row.props.trailing;
  let badges!: ReactTestRenderer;
  await act(() => { badges = create(counts); });
  expect(badges.root.findAllByProps({ accessible: true }).map(n => n.props.accessibilityLabel)).toEqual(["Done: 3"]);
  const Counts = counts.type;
  await act(() => badges.update(<Counts {...counts.props} chats={[{ status: "running" }, ...chats]} />));
  const rings = badges.root.findAllByType("StatusRing" as never);
  expect(rings.map(n => n.props)).toEqual([{ color: expect.any(String) }]);
  expect(badges.root.findAll(n => n.props.style?.width === 7 && n.props.style.height === 7)).toHaveLength(1);
  expect(badges.root.findAll(n => n.props.accessibilityLabel === "Working: 1")).toHaveLength(1);
  expect(loop).not.toHaveBeenCalled();
  await act(() => badges.update(<Counts {...counts.props} chats={[]} />));
  expect(badges.toJSON()).toBeNull();
  await act(() => badges.unmount());
  row.props.onPress();
  expect(openScreen).not.toHaveBeenCalled();
  const Picker = openPopover.mock.calls[0]![0];
  await act(() => { tree.update(<Picker {...props} close={vi.fn()} />); });
  const { entries } = tree.root.find((node) => !!node.props.entries).props;
  expect(entries[0].label).toBe("Jiang");
  expect(entries[3]).toMatchObject({ label: "first", trailing: "Pinned" });
  expect(entries[4]).toMatchObject({ label: "third", selected: true });
  entries[5].onSelect();
  expect(openScreen.mock.calls[0]![0].params.chatId).toBe("second");
  entries[1].onSelect();
  expect(openScreen.mock.calls[1]![0].params.draftId).toBeTruthy();
  await act(() => tree.unmount());
});
