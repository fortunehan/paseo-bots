import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { DocumentFrame, Icon, Loading, Markdown } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, View } from "react-native";
import { chatFilePreviewRpc } from "../shared/rpc";
import { useStrings } from "./i18n";
import { surfaceStrings } from "./i18n/surface";
import { errorText, nativeTokens } from "./native";
import { ui } from "./typography";
import { HeaderButton } from "./ui/HeaderButton";

type Colors = PluginTheme["colors"];

export const FILE_PREVIEW_TEST_ID = "bots-file-preview";

/** A local file a native chat linked to, previewed beside the chat. */
export type FilePreviewTarget = { agentId: string; path: string };

/** Below this width the preview sits under the chat instead of beside it. */
export const FILE_PREVIEW_SIDE_MIN_WIDTH = 760;

export function filePreviewPlacement(width: number, compact: boolean): "side" | "bottom" {
  return compact || (width > 0 && width < FILE_PREVIEW_SIDE_MIN_WIDTH) ? "bottom" : "side";
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fileName(path: string): string {
  return path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1) || path;
}

const MIME = { html: "text/html", pdf: "application/pdf" } as const;

/** A `blob:` URL for the file's bytes on web, revoked when the preview changes or closes. */
function useBlobUrl(base64: string | undefined, kind: string | undefined): string | null {
  const url = useMemo(() => {
    if (!base64 || (kind !== "html" && kind !== "pdf")) return null;
    const create = (globalThis as { URL?: { createObjectURL?(blob: Blob): string } }).URL?.createObjectURL;
    if (Platform.OS !== "web" || typeof create !== "function" || typeof atob !== "function" || typeof Blob !== "function") return null;
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    // React Native's Blob typing lacks byte arrays; the web Blob takes them.
    return URL.createObjectURL(new Blob([bytes as unknown as Blob], { type: MIME[kind], lastModified: Date.now() }));
  }, [base64, kind]);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return url;
}

/** The file preview pane in the Bots page: Markdown rendered, HTML and PDF in a document frame, anything else described. */
export function FilePreviewPane({ colors, target, placement, onClose, onOpenInWorkspace }: {
  colors: Colors;
  target: FilePreviewTarget;
  placement: "side" | "bottom";
  onClose(): void;
  /** Opens the file in the chat's workspace, as better-paseo does; `path` is relative inside the workspace folder. */
  onOpenInWorkspace?(path: string): void;
}) {
  const t = useStrings(surfaceStrings);
  const tokens = nativeTokens(colors);
  const read = useRpc(chatFilePreviewRpc);
  const file = useQuery({
    queryKey: ["paseo-bots", "file-preview", target.agentId, target.path],
    queryFn: () => read({ agentId: target.agentId, path: target.path }),
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  const data = file.data;
  const blobUrl = useBlobUrl(data?.base64, data?.kind);
  const name = data?.name ?? fileName(target.path);
  const openPath = data?.workspacePath ?? target.path;
  const canFrame = typeof DocumentFrame === "function" && blobUrl !== null;

  const openButton = onOpenInWorkspace ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t("filePreview.openInWorkspace")}
      onPress={() => onOpenInWorkspace(openPath)}
      style={({ pressed }) => ({
        flexShrink: 0,
        minHeight: 26,
        paddingHorizontal: 10,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: colors.border,
        backgroundColor: pressed ? tokens.interactionHighlight : colors.surface0,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
      })}
    >
      <Icon name="ExternalLink" size={14} color={colors.foregroundMuted} />
      <Text numberOfLines={1} style={{ fontSize: ui(12), color: colors.foreground }}>{t("filePreview.openInWorkspace")}</Text>
    </Pressable>
  ) : null;

  const message = (text: string) => (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 }}>
      <Icon name="FileText" size={28} color={colors.foregroundMuted} />
      <Text selectable style={{ fontSize: ui(14), fontWeight: "500", color: colors.foreground, textAlign: "center" }}>{name}</Text>
      {data ? <Text style={{ fontSize: ui(12), color: colors.foregroundMuted }}>{formatFileSize(data.size)}</Text> : null}
      <Text selectable style={{ fontSize: ui(13), color: colors.foregroundMuted, textAlign: "center", maxWidth: 420 }}>{text}</Text>
      {openButton}
    </View>
  );

  let body;
  let described = true;
  if (file.isPending) {
    described = false;
    body = typeof Loading === "function"
      ? <Loading />
      : <View accessibilityLabel={t("filePreview.loading", { name })} style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color={colors.foregroundMuted} /></View>;
  } else if (file.isError || !data) {
    body = message(t("filePreview.cannotPreview", { error: errorText(file.error) }));
  } else if (data.kind === "markdown" && typeof data.text === "string") {
    described = false;
    body = (
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}>
        {typeof Markdown === "function"
          ? <Markdown>{data.text}</Markdown>
          : <Text selectable style={{ fontSize: ui(13), color: colors.foreground }}>{data.text}</Text>}
      </ScrollView>
    );
  } else if ((data.kind === "html" || data.kind === "pdf") && canFrame) {
    described = false;
    body = <DocumentFrame key={blobUrl} url={blobUrl} testID={`${FILE_PREVIEW_TEST_ID}-frame`} />;
  } else {
    body = message(t("filePreview.noPreview"));
  }

  return (
    <View
      testID={FILE_PREVIEW_TEST_ID}
      style={{
        flex: 1,
        minWidth: 0,
        minHeight: 0,
        backgroundColor: colors.surface0,
        ...(placement === "side"
          ? { borderLeftWidth: 1, borderLeftColor: colors.border }
          : { borderTopWidth: 1, borderTopColor: colors.border }),
      }}
    >
      <View style={{ height: 36, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 12, paddingRight: 6, borderBottomWidth: 1, borderBottomColor: colors.border }}>
        <Icon name="FileText" size={14} color={colors.foregroundMuted} />
        <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: ui(13), color: colors.foreground }}>{name}</Text>
        <View style={{ flex: 1 }} />
        {described || file.isPending ? null : openButton}
        <HeaderButton colors={colors} compact={false} icon="X" label={t("filePreview.close")} onPress={onClose} />
      </View>
      <View style={{ flex: 1, minHeight: 0 }}>{body}</View>
    </View>
  );
}
