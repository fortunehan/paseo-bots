import type { PluginTheme } from "@getpaseo/plugin";
import { Text, View } from "react-native";
import { StatusWaitingRing } from "../BotSidebar";
import type { BotHost } from "../data";
import { useStrings } from "../i18n";
import { chatStrings } from "../i18n/chat";
import { CONTENT_MAX_WIDTH, nativeTokens } from "../native";
import type { PaseoAgent } from "../paseo";
import { ui } from "../typography";
import { SubagentsTrack } from "./SubagentsTrack";

type Colors = PluginTheme["colors"];

export interface NativeSubagentsBarProps {
  colors: Colors;
  host: BotHost;
  chatId: string;
  subagents: readonly PaseoAgent[];
  /** Subagents or background work the parent chat is waiting on (agentWaitingOn). */
  waitingOn: number;
  compact: boolean;
  /** True while the keyboard is up: the bar then shows its one collapsed line only. */
  keyboardOpen: boolean;
  onOpenAgentInPaseo?(agentId: string): void;
}

/** Share of the chat pane the bar may take, so an expanded list cannot push Paseo's chat out of view. */
export const BAR_MAX_HEIGHT = "50%";

function WaitingRow({ colors }: { colors: Colors }) {
  const t = useStrings(chatStrings);
  return (
    <View style={{ width: "100%", maxWidth: CONTENT_MAX_WIDTH, alignSelf: "center", paddingHorizontal: 16, paddingBottom: 4 }}>
      <View style={{ minHeight: 24, flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 8 }}>
        <StatusWaitingRing color={nativeTokens(colors).statusDotRunning} />
        <Text style={{ color: colors.foregroundMuted, fontSize: ui(12) }}>{t("stream.waitingOnAgents")}</Text>
      </View>
    </View>
  );
}

/**
 * Top of Paseo's embedded chat, under the header: Paseo only draws its own agent tracks in a pane
 * surface, so the subagent bar and the waiting hint live here instead. Absent without subagents;
 * it stays visible while the keyboard is open, but collapsed, so it cannot crowd the composer.
 */
export function NativeSubagentsBar({ colors, host, chatId, subagents, waitingOn, compact, keyboardOpen, onOpenAgentInPaseo }: NativeSubagentsBarProps) {
  if (subagents.length === 0) return null;
  return (
    <View style={{ maxHeight: BAR_MAX_HEIGHT, flexShrink: 1, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface0, paddingTop: 8 }}>
      {waitingOn > 0 ? <WaitingRow colors={colors} /> : null}
      <SubagentsTrack colors={colors} host={host} chatId={chatId} subagents={subagents} compact={compact} shrinkToFit forceCollapsed={keyboardOpen} onOpenAgentInPaseo={onOpenAgentInPaseo} />
    </View>
  );
}
