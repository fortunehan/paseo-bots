import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, type ReactNode } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FilePreviewPane, previewBlob, type FilePreviewTarget } from "../client/FilePreviewPane";

const read = vi.fn();
vi.mock("@getpaseo/plugin/client", () => ({ useRpc: () => read }));
vi.mock("@getpaseo/plugin/client/ui", async () => {
  const React = await import("react");
  return {
    Icon: "Icon",
    Loading: "Loading",
    DocumentFrame: (props: Record<string, unknown>) => React.createElement("DocumentFrame", props),
    Markdown: ({ children }: { children: string }) => React.createElement("Markdown", null, children),
  };
});
vi.mock("../client/ui/HeaderButton", () => ({ HeaderButton: "HeaderButton" }));
vi.mock("react-native", async () => {
  const React = await import("react");
  const Pressable = ({ children, style, ...rest }: Record<string, unknown>) =>
    React.createElement("Pressable", { ...rest, style: typeof style === "function" ? style({ pressed: false }) : style }, children as ReactNode);
  return { Platform: { OS: "web", select: (map: Record<string, unknown>) => map.web ?? map.default }, Pressable, Text: "Text", View: "View", ScrollView: "ScrollView", ActivityIndicator: "ActivityIndicator" };
});

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const colors = { surface0: "#111111", surface1: "#1a1a1a", surface2: "#262626", foreground: "#ffffff", foregroundMuted: "#999999", border: "#333333", accent: "#3366ff" } as never;

const md = (text: string) => ({ path: "/ws/report.md", name: "report.md", size: text.length, kind: "markdown", text, workspacePath: "report.md" });

afterEach(() => {
  read.mockReset();
  vi.restoreAllMocks();
});

async function settle() {
  for (let i = 0; i < 5; i++) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
}

function mount(strict = false) {
  const client = new QueryClient();
  const onOpenInWorkspace = vi.fn();
  let root!: ReactTestRenderer;
  const tree = (target: FilePreviewTarget | null) => {
    const pane = target ? <FilePreviewPane colors={colors} target={target} placement="side" onClose={() => {}} onOpenInWorkspace={onOpenInWorkspace} /> : null;
    const inner = <QueryClientProvider client={client}>{pane}</QueryClientProvider>;
    return strict ? <StrictMode>{inner}</StrictMode> : inner;
  };
  const show = async (target: FilePreviewTarget | null) => {
    await act(async () => { if (root) root.update(tree(target)); else root = create(tree(target)); });
    await settle();
  };
  const markdown = () => root.root.findAllByType("Markdown" as never).map((node) => node.props.children).join("");
  const texts = () => root.root.findAllByType("Text" as never).map((node) => [node.props.children].flat().join("")).join(" | ");
  const button = (label: string) => root.root.findAllByType("Pressable" as never).find((node) => node.props.accessibilityLabel === label);
  return { show, markdown, texts, button, onOpenInWorkspace, root: () => root };
}

const target = (request: number, extra: Partial<FilePreviewTarget> = {}): FilePreviewTarget => ({ agentId: "chat-1", path: "/ws/report.md", request, ...extra });

describe("FilePreviewPane", () => {
  it("reads the file again on every click: edited, deleted and restored", async () => {
    const pane = mount();
    read.mockResolvedValueOnce(md("# v1"));
    await pane.show(target(1));
    expect(pane.markdown()).toBe("# v1");
    read.mockResolvedValueOnce(md("# v2"));
    await pane.show(target(2));
    expect(pane.markdown()).toBe("# v2");
    read.mockRejectedValueOnce(new Error("File not found: /ws/report.md"));
    await pane.show(target(3));
    expect(pane.texts()).toContain("File not found");
    read.mockResolvedValueOnce(md("# v3"));
    await pane.show(target(4));
    expect(pane.markdown()).toBe("# v3");
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("reads again when the pane is closed and reopened while the first read is still pending", async () => {
    const pane = mount();
    let finish!: () => void;
    const late = new Promise<void>((resolve) => { finish = resolve; });
    read.mockImplementationOnce(async () => { await late; return md("# v1"); });
    await pane.show(target(1));
    await pane.show(null);
    // The file is now v2; the click numbering of the reopened pane starts over, as it did before r3.
    read.mockResolvedValueOnce(md("# v2"));
    await pane.show(target(1));
    await act(async () => { finish(); });
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    expect(pane.markdown()).toBe("# v2");
  });

  it("offers Retry after a failed read, without closing the pane", async () => {
    const pane = mount();
    read.mockRejectedValueOnce(new Error("File not found: /ws/report.md"));
    await pane.show(target(1));
    read.mockResolvedValueOnce(md("# back"));
    await act(async () => pane.button("Retry")!.props.onPress());
    await settle();
    expect(pane.markdown()).toBe("# back");
  });

  it("says an excluded file isn't previewed and keeps Open in workspace with the link's lines", async () => {
    const pane = mount();
    read.mockResolvedValueOnce({ path: "/ws/.env", name: ".env", kind: "excluded", workspacePath: ".env" });
    await pane.show(target(1, { path: "/ws/.env", lineStart: 4, lineEnd: 8 }));
    expect(pane.texts()).toContain("isn't previewed");
    await act(async () => pane.button("Open in workspace")!.props.onPress());
    expect(pane.onOpenInWorkspace).toHaveBeenCalledWith({ path: ".env", lineStart: 4, lineEnd: 8 });
  });

  it("frames HTML as UTF-8 and revokes every blob URL it creates, in StrictMode too", async () => {
    const created: string[] = [];
    const revoked: string[] = [];
    const types: string[] = [];
    vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      types.push((blob as Blob).type);
      created.push(`blob:${created.length + 1}`);
      return created[created.length - 1]!;
    });
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => { revoked.push(url); });
    const pane = mount(true);
    const html = { path: "/ws/page.html", name: "page.html", size: 14, kind: "html", base64: Buffer.from("<h1>中文</h1>").toString("base64"), workspacePath: "page.html" };
    read.mockResolvedValue(html);
    await pane.show(target(1, { path: "/ws/page.html" }));
    const frame = pane.root().root.findByType("DocumentFrame" as never);
    expect(created).toContain(frame.props.url);
    expect(revoked).not.toContain(frame.props.url);
    await pane.show(target(2, { path: "/ws/page.html" }));
    await pane.show(null);
    expect(created.length).toBeGreaterThan(0);
    expect([...revoked].sort()).toEqual([...created].sort());
    expect(new Set(types)).toEqual(new Set(["text/html;charset=utf-8"]));
  });

  it("keeps the HTML bytes intact in the blob", async () => {
    const blob = previewBlob(Buffer.from("<h1>中文</h1>").toString("base64"), "html")!;
    expect(blob.type).toBe("text/html;charset=utf-8");
    expect(await blob.text()).toBe("<h1>中文</h1>");
  });
});
