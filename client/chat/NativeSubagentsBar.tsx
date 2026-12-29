import type { PluginTheme } from "@getpaseo/plugin";
import { View } from "react-native";
import type { BotHost } from "../data";
import { useStrings } from "../i18n";
import { chatStrings } from "../i18n/chat";
import type { PaseoAgent } from "../paseo";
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

/**
 * Top of Paseo's embedded chat, under the header: Paseo only draws its own agent tracks in a pane
 * surface, so the subagent bar lives here instead, with the waiting hint on its one line. Absent without subagents;
 * it stays visible while the keyboard is open, but collapsed, so it cannot crowd the composer.
 */
export function NativeSubagentsBar({ colors, host, chatId, subagents, waitingOn, compact, keyboardOpen, onOpenAgentInPaseo }: NativeSubagentsBarProps) {
  const t = useStrings(chatStrings);
  if (subagents.length === 0) return null;
  return (
    <View style={{ maxHeight: BAR_MAX_HEIGHT, flexShrink: 1, borderBottomWidth: 1, borderBottomColor: colors.border, backgroundColor: colors.surface0, paddingTop: 6 }}>
      <SubagentsTrack
        colors={colors}
        host={host}
        chatId={chatId}
        subagents={subagents}
        compact={compact}
        shrinkToFit
        forceCollapsed={keyboardOpen}
        waitingLabel={waitingOn > 0 ? t("stream.waitingOnAgents") : undefined}
        onOpenAgentInPaseo={onOpenAgentInPaseo}
      />
    </View>
  );
}
