import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { DocumentFrame, Icon, Loading, Markdown } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, View } from "react-native";
import type { ParsedFileLink } from "../shared/file-link";
import { chatFilePreviewRpc } from "../shared/rpc";
import { useStrings } from "./i18n";
import { surfaceStrings } from "./i18n/surface";
import { errorText, nativeTokens } from "./native";
import { ui } from "./typography";
import { HeaderButton } from "./ui/HeaderButton";

type Colors = PluginTheme["colors"];

export const FILE_PREVIEW_TEST_ID = "bots-file-preview";

/** A local file a native chat linked to, previewed beside the chat. `request` counts the clicks on it. */
export type FilePreviewTarget = ParsedFileLink & { agentId: string; request: number };

let filePreviewRequests = 0;

/** A number never handed out before in this app session, for a click on a file link or a pane opening. */
export function nextFilePreviewRequest(): number {
  return ++filePreviewRequests;
}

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

/**
 * The MIME type of a previewed document. The file is read as UTF-8 text everywhere else in the preview, and
 * an HTML file without `<meta charset>` would otherwise be decoded as windows-1252 in the sandboxed frame.
 */
export const PREVIEW_MIME = { html: "text/html;charset=utf-8", pdf: "application/pdf" } as const;

/** The file's bytes as a Blob for a document frame; null where there is no web Blob. */
export function previewBlob(base64: string, kind: keyof typeof PREVIEW_MIME): Blob | null {
  if (typeof atob !== "function" || typeof Blob !== "function") return null;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  // React Native's Blob typing lacks byte arrays; the web Blob takes them.
  return new Blob([bytes as unknown as Blob], { type: PREVIEW_MIME[kind], lastModified: Date.now() });
}

/** A `blob:` URL for the file's bytes on web, created and revoked by the same effect. */
function useBlobUrl(base64: string | undefined, kind: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const urls = (globalThis as { URL?: { createObjectURL?(blob: Blob): string; revokeObjectURL?(url: string): void } }).URL;
    if (!base64 || (kind !== "html" && kind !== "pdf") || Platform.OS !== "web" || typeof urls?.createObjectURL !== "function") {
      setUrl(null);
      return;
    }
    const blob = previewBlob(base64, kind);
    if (!blob) return;
    const created = urls.createObjectURL(blob);
    setUrl(created);
    return () => {
      urls.revokeObjectURL?.(created);
      setUrl((current) => (current === created ? null : current));
    };
  }, [base64, kind]);
  return url;
}

/** The file preview pane in the Bots page: Markdown rendered, HTML and PDF in a document frame, anything else described. */
export function FilePreviewPane({ colors, target, placement, onClose, onOpenInWorkspace }: {
  colors: Colors;
  target: FilePreviewTarget;
  placement: "side" | "bottom";
  onClose(): void;
  /** Opens the file in the chat's workspace, as better-paseo does; `path` is relative inside the workspace folder. */
  onOpenInWorkspace?(link: ParsedFileLink): void;
}) {
  const t = useStrings(surfaceStrings);
  const tokens = nativeTokens(colors);
  const read = useRpc(chatFilePreviewRpc);
  // A pane opened again must not join a read the closed one left running.
  const [opening] = useState(nextFilePreviewRequest);
  const file = useQuery({
    queryKey: ["paseo-bots", "file-preview", target.agentId, target.path, opening, target.request],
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

  const button = (label: string, icon: string, onPress: () => void) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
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
      <Icon name={icon} size={14} color={colors.foregroundMuted} />
      <Text numberOfLines={1} style={{ fontSize: ui(12), color: colors.foreground }}>{label}</Text>
    </Pressable>
  );
  const openButton = onOpenInWorkspace
    ? button(t("filePreview.openInWorkspace"), "ExternalLink", () => onOpenInWorkspace({ path: openPath, lineStart: target.lineStart, lineEnd: target.lineEnd }))
    : null;

  const message = (text: string, retry = false) => (
    <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 }}>
      <Icon name="FileText" size={28} color={colors.foregroundMuted} />
      <Text selectable style={{ fontSize: ui(14), fontWeight: "500", color: colors.foreground, textAlign: "center" }}>{name}</Text>
      {data?.size !== undefined ? <Text style={{ fontSize: ui(12), color: colors.foregroundMuted }}>{formatFileSize(data.size)}</Text> : null}
      <Text selectable style={{ fontSize: ui(13), color: colors.foregroundMuted, textAlign: "center", maxWidth: 420 }}>{text}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 8 }}>
        {retry ? button(t("filePreview.retry"), "RefreshCw", () => void file.refetch()) : null}
        {openButton}
      </View>
    </View>
  );

  let body;
  let described = true;
  if (file.isPending || (file.isFetching && file.isError)) {
    described = false;
    body = typeof Loading === "function"
      ? <Loading />
      : <View accessibilityLabel={t("filePreview.loading", { name })} style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color={colors.foregroundMuted} /></View>;
  } else if (file.isError || !data) {
    body = message(t("filePreview.cannotPreview", { error: errorText(file.error) }), true);
  } else if (data.kind === "excluded") {
    body = message(t("filePreview.excluded"));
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
