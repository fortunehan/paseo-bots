import type { PluginTheme } from "@getpaseo/plugin";
import { Text, View } from "react-native";
import { StatusWaitingRing } from "../BotSidebar";
import type { BotHost } from "../data";
import { useStrings } from "../i18n";
import { chatStrings } from "../i18n/chat";
import { homeIndicatorInset } from "../keyboard";
import { CONTENT_MAX_WIDTH, nativeTokens } from "../native";
import type { PaseoAgent } from "../paseo";
import { ui } from "../typography";
import { SubagentsTrack } from "./SubagentsTrack";

type Colors = PluginTheme["colors"];

export interface NativeSubagentsFooterProps {
  colors: Colors;
  host: BotHost;
  chatId: string;
  subagents: readonly PaseoAgent[];
  /** Subagents or background work the parent chat is waiting on (agentWaitingOn). */
  waitingOn: number;
  compact: boolean;
  keyboardOpen: boolean;
  onOpenAgentInPaseo?(agentId: string): void;
}

/** Share of the chat pane the footer may take, so an expanded list cannot push Paseo's chat out of view. */
export const FOOTER_MAX_HEIGHT = "50%";

function WaitingRow({ colors }: { colors: Colors }) {
  const t = useStrings(chatStrings);
  return (
    <View style={{ width: "100%", maxWidth: CONTENT_MAX_WIDTH, alignSelf: "center", paddingHorizontal: 16, paddingBottom: 6 }}>
      <View style={{ minHeight: 24, flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: 8 }}>
        <StatusWaitingRing color={nativeTokens(colors).statusDotRunning} />
        <Text style={{ color: colors.foregroundMuted, fontSize: ui(12) }}>{t("stream.waitingOnAgents")}</Text>
      </View>
    </View>
  );
}

/**
 * Below Paseo's embedded chat: Paseo only draws its own agent tracks in a pane surface, so the
 * subagent bar and the waiting hint live here instead. Absent without subagents and while the
 * keyboard is open, so the embedded layout is untouched in both cases.
 */
export function NativeSubagentsFooter({ colors, host, chatId, subagents, waitingOn, compact, keyboardOpen, onOpenAgentInPaseo }: NativeSubagentsFooterProps) {
  if (subagents.length === 0 || keyboardOpen) return null;
  return (
    <View style={{ maxHeight: FOOTER_MAX_HEIGHT, flexShrink: 1, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface0, paddingTop: 8, paddingBottom: homeIndicatorInset() }}>
      {waitingOn > 0 ? <WaitingRow colors={colors} /> : null}
      <SubagentsTrack colors={colors} host={host} chatId={chatId} subagents={subagents} compact={compact} shrinkToFit onOpenAgentInPaseo={onOpenAgentInPaseo} />
    </View>
  );
}
