import { openExternalUrl, type PluginPopoverProps, type PluginScreenLocation } from "@getpaseo/plugin/client";
import { ScrollView } from "@getpaseo/plugin/client/ui";
import { useEffect, useState } from "react";
import { Animated, Platform, Text, View } from "react-native";
import type { Bot, BotListUi } from "../shared/bot";
import { displayTitle } from "../shared/chat";
import { chatBucket, type ChatBucketInput } from "../shared/sidebar";
import { Avatar } from "./Avatar";
import { ChatStatusSlot } from "./BotSidebar";
import { useBotChats, useBotHost } from "./data";
import { useStrings } from "./i18n";
import { surfaceStrings } from "./i18n/surface";
import { nativeTokens } from "./native";
import { chatCounts, groups, menuChats } from "./pinned-chat-model";
import { chatScreen, noteNavigation, paseoAgentUrl, startedChat } from "./screen-navigation";
import { ui } from "./typography";
import { MenuEntries, type MenuEntry } from "./ui/Menu";
import { tooltip } from "./ui/Tooltip";

const dot = { width: 7, height: 7, borderRadius: 3.5 };

function RunningDot({ color }: { color: string }) {
  const [opacity] = useState(() => new Animated.Value(1));
  useEffect(() => {
    const options = { duration: 800, useNativeDriver: Platform.OS !== "web", isInteraction: false };
    const pulse = Animated.loop(Animated.sequence([
      Animated.timing(opacity, { ...options, toValue: 0.4 }),
      Animated.timing(opacity, { ...options, toValue: 1 }),
    ]));
    pulse.start();
    return () => pulse.stop();
  }, [opacity]);
  return <Animated.View style={{ ...dot, backgroundColor: color, opacity }} />;
}

export function StatusCounts({ colors, chats }: { colors: PluginPopoverProps["theme"]["colors"]; chats: readonly ChatBucketInput[] }) {
  const t = useStrings(surfaceStrings);
  const tokens = nativeTokens(colors);
  if (!chats.length) return null;
  const counts = chatCounts(chats);
  const tint = {
    needs_input: tokens.statusDotWarning,
    running: tokens.statusDotRunning,
    attention: tokens.statusDotSuccess,
    done: colors.foregroundMuted,
  };
  return (
    <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
      {groups.map((group) => {
        if (!counts[group]) return null;
        const label = `${t(`sidebar.status.${group}`)}: ${counts[group]}`;
        return (
          <View key={group} accessible accessibilityLabel={label} {...tooltip(label, "bottom")}
            style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            {group === "running" ? <RunningDot color={tint.running} /> : (
              <View style={{ ...dot, backgroundColor: tint[group] }} />
            )}
            <Text style={{ color: tint[group], fontSize: ui(12), fontVariant: ["tabular-nums"] }}>{counts[group]}</Text>
          </View>
        );
      })}
    </View>
  );
}

type Props = PluginPopoverProps & { bot: Bot; listUi: BotListUi; current: PluginScreenLocation | null };

export function PinnedChatMenu({ bot, listUi, current, theme, layout, host, close, openScreen }: Props) {
  const t = useStrings(surfaceStrings);
  const { colors } = theme;
  const tokens = nativeTokens(colors);
  const target = useBotHost(bot.hostId, host);
  const chats = useBotChats(target, bot);
  const selected = current?.screenId === "bot-chat" && current.params.botId === bot.id
    ? current.params.chatId || startedChat(host.id, current.params.draftId)
    : null;

  function select(chatId: string | null) {
    if (chatId && listUi.pinnedOpen === "paseo" && target.online) {
      void openExternalUrl(paseoAgentUrl(target.key, chatId));
      return;
    }
    noteNavigation();
    openScreen(chatScreen({ botId: bot.id, chatId }, bot.name));
  }

  const entries: MenuEntry[] = [
    { kind: "header", label: bot.name, subtitle: bot.title || undefined, leading: <Avatar avatar={bot.avatar} size={22} dark={tokens.dark} /> },
    { label: t("sidebar.newChat"), icon: "Plus", onSelect: () => select(null), disabled: !target.online },
  ];
  const notice = !target.online ? t("surface.offline", { host: target.label })
    : chats.isPending ? t("sidebar.loadingChats") : chats.error?.message;
  if (notice) entries.push({ kind: "header", label: notice });
  if (chats.data?.length) {
    entries.push({ kind: "separator" });
    for (const { chat, pinned } of menuChats(chats.data, bot.id, listUi)) {
      entries.push({
        label: displayTitle(chat.title),
        leading: <ChatStatusSlot colors={colors} tokens={tokens} bucket={chatBucket(chat)} />,
        selected: selected === chat.id,
        trailing: pinned ? t("sidebar.pinned") : undefined,
        onSelect: () => select(chat.id),
      });
    }
  }
  return (
    <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ paddingVertical: 6 }}>
      <MenuEntries colors={colors} entries={entries} compact={layout.compact} onClose={close} />
    </ScrollView>
  );
}
