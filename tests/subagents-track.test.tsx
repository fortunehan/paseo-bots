import { act, create, type ReactTestInstance, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SubagentsTrack } from "../client/chat/SubagentsTrack";
import type { BotHost } from "../client/data";
import type { PaseoAgent } from "../client/paseo";

const mocked = vi.hoisted(() => ({
  invalidateQueries: vi.fn(async () => {}),
  stopAgent: vi.fn(async () => {}),
  toastError: vi.fn(),
}));

vi.mock("@getpaseo/plugin/client/ui", async () => {
  const React = await import("react");
  return {
    Icon: (props: object) => React.createElement("Icon", props),
    ScrollView: (props: object) => React.createElement("ScrollView", props),
    useToast: () => ({ error: mocked.toastError, show: vi.fn() }),
  };
});
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: mocked.invalidateQueries }),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "web" },
  ActivityIndicator: "ActivityIndicator",
  Pressable: "Pressable",
  Text: "Text",
  View: "View",
}));
vi.mock("../client/BotSidebar", async () => {
  const React = await import("react");
  return {
    ChatStatusSlot: (props: object) => React.createElement("ChatStatusSlot", props),
    StatusWaitingRing: (props: object) => React.createElement("StatusWaitingRing", props),
  };
});
vi.mock("../client/native", () => ({
  CONTENT_MAX_WIDTH: 820,
  errorText: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  nativeTokens: () => ({ interactionHighlight: "#222", foregroundExtraMuted: "#666", statusDotDanger: "#f12e2f" }),
  useHover: () => ({ hovered: false, hoverProps: {} }),
}));
vi.mock("../client/stop-agent", () => ({ stopAgent: mocked.stopAgent }));
vi.mock("../client/typography", () => ({ ui: (size: number) => size }));
vi.mock("../client/ui/Tooltip", () => ({ tooltip: (label: string) => ({ "data-tooltip": label }) }));

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const colors = {
  surface0: "#111",
  surface1: "#181818",
  surface2: "#242424",
  foreground: "#eee",
  foregroundMuted: "#999",
  border: "#333",
} as never;

const host: BotHost = {
  api: {} as never,
  key: "local",
  label: "Local",
  isLocal: true,
  online: true,
};

function makeChild(id: string, overrides: Partial<PaseoAgent> = {}): PaseoAgent {
  return {
    id,
    title: id,
    status: "idle",
    updatedAt: "2026-12-16T00:00:00Z",
    createdAt: "2026-12-16T00:00:00Z",
    archivedAt: null,
    internal: false,
    pendingPermissions: [],
    requiresAttention: false,
    attentionReason: null,
    provider: "opencode",
    model: "claude-haiku-4-5",
    ...overrides,
  } as unknown as PaseoAgent;
}

function textContent(node: ReactTestInstance): string {
  return node.findAllByType("Text" as never).map((t) => String(t.props.children)).join(" ");
}

let root: ReactTestRenderer | undefined;
beforeEach(() => {
  vi.clearAllMocks();
});
afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = undefined;
});

describe("SubagentsTrack", () => {
  it("renders nothing when there are no subagents", async () => {
    await act(async () => {
      root = create(
        <SubagentsTrack colors={colors} host={host} chatId="chat-1" subagents={[]} compact={false} />,
      );
    });
    expect(root!.toJSON()).toBeNull();
  });

  it("shows collapsed summary pill, expands to list children, opens in Paseo, and stops running children", async () => {
    const onOpenAgentInPaseo = vi.fn();
    const children = [
      makeChild("sub-1", { title: "Latency profiler", status: "running", model: "claude-haiku-4-5" }),
      makeChild("sub-2", { title: "Fetch schema stats", status: "idle", model: "gemini-2.5-flash", waitingOn: 1 } as Partial<PaseoAgent>),
      makeChild("sub-3", { title: "Summary notes", status: "idle", model: "gpt-5.4" }),
    ];

    await act(async () => {
      root = create(
        <SubagentsTrack
          colors={colors}
          host={host}
          chatId="chat-1"
          subagents={children}
          compact={false}
          onOpenAgentInPaseo={onOpenAgentInPaseo}
        />,
      );
    });

    expect(textContent(root!.root)).toContain("3 subagents · 1 working · 1 waiting");

    const expandButton = root!.root.findAllByType("Pressable" as never)[0]!;
    await act(async () => {
      expandButton.props.onPress();
    });

    expect(textContent(root!.root)).toContain("Latency profiler");
    expect(textContent(root!.root)).toContain("Working · claude-haiku-4-5");
    expect(textContent(root!.root)).toContain("Waiting · gemini-2.5-flash");
    expect(textContent(root!.root)).toContain("Done · gpt-5.4");

    const openSecond = root!.root.find((node) => node.props.accessibilityLabel === "Open Fetch schema stats in Paseo");
    await act(async () => {
      openSecond.props.onPress();
    });
    expect(onOpenAgentInPaseo).toHaveBeenCalledWith("sub-2");

    const stopButtons = root!.root.findAll((node) => node.props.accessibilityLabel === "Stop subagent");
    expect(stopButtons).toHaveLength(1);
    await act(async () => {
      await stopButtons[0]!.props.onPress();
    });
    expect(mocked.stopAgent).toHaveBeenCalledWith(host.api, "sub-1");
    expect(onOpenAgentInPaseo).toHaveBeenCalledTimes(1);
    expect(mocked.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["paseo-bots", "subagents", "local", "chat-1"] });
    expect(mocked.invalidateQueries).toHaveBeenCalledWith({ queryKey: ["paseo-bots", "chats"] });
  });

  it("keeps its natural sizing unless asked to shrink, and then scrolls the list inside a limited parent", async () => {
    const subagents = [makeChild("sub-1", { title: "Worker", status: "running" })];
    const sizing = async (shrinkToFit?: boolean) => {
      await act(async () => {
        root = create(<SubagentsTrack colors={colors} host={host} chatId="chat-1" subagents={subagents} compact={false} shrinkToFit={shrinkToFit} />);
      });
      await act(async () => {
        root!.root.findAllByType("Pressable" as never)[0]!.props.onPress();
      });
      const flat = (style: unknown) => Object.assign({}, ...[style].flat(3).filter(Boolean));
      const scroll = root!.root.findAllByType("ScrollView" as never)[0]!;
      let panel = scroll.parent!;
      while ((panel.type as unknown) !== "View") panel = panel.parent!;
      const result = { scroll: flat(scroll.props.style), panel: flat(panel.props.style), outer: flat(root!.root.findAllByType("View" as never)[0]!.props.style) };
      await act(async () => root!.unmount());
      root = undefined;
      return result;
    };
    const natural = await sizing();
    expect(natural.scroll).toEqual({ maxHeight: 280 });
    expect(natural.panel.flexShrink).toBeUndefined();
    expect(natural.outer.flexShrink).toBeUndefined();
    const fitted = await sizing(true);
    expect(fitted.scroll).toMatchObject({ maxHeight: 280, flexShrink: 1, minHeight: 0 });
    expect(fitted.panel).toMatchObject({ flexShrink: 1, minHeight: 0, overflow: "hidden" });
    expect(fitted.outer).toMatchObject({ flexShrink: 1, minHeight: 0 });
  });

  describe("placement", () => {
    const subagents = [makeChild("sub-1", { title: "Worker", status: "running" })];
    const flat = (style: unknown) => Object.assign({}, ...[style].flat(3).filter(Boolean));
    const placement = async (shrinkToFit: boolean) => {
      await act(async () => {
        root = create(<SubagentsTrack colors={colors} host={host} chatId="chat-1" subagents={subagents} compact={false} shrinkToFit={shrinkToFit} />);
      });
      const outer = root!.root.find((n) => (n.type as unknown) === "View" && flat(n.props.style).paddingHorizontal === 16);
      const column = root!.root.find((n) => typeof n.props.onLayout === "function");
      const result = { outer: flat(outer.props.style), column: flat(column.props.style) };
      await act(async () => root!.unmount());
      root = undefined;
      return result;
    };

    it("keeps the native bar's pill and expanded list against the left edge, with the column still capped and the 16px inset", async () => {
      const native = await placement(true);
      expect(native.outer).toMatchObject({ alignItems: "flex-start", paddingHorizontal: 16 });
      expect(native.column).toMatchObject({ width: "100%", maxWidth: 820 });
    });

    it("leaves the custom view's centred column unchanged", async () => {
      const custom = await placement(false);
      expect(custom.outer).toMatchObject({ alignItems: "center", paddingHorizontal: 16, paddingBottom: 8 });
      expect(custom.column).toMatchObject({ width: "100%", maxWidth: 820 });
    });
  });

  describe("waiting hint", () => {
    const subagents = [makeChild("sub-1", { title: "Worker", status: "running" })];
    const WAITING = "Waiting on agents";
    const hintsIn = () => root!.root.findAll((n) => (n.type as unknown) === "View" && n.props["aria-hidden"] === true);
    const iconNames = () => root!.root.findAllByType("Icon" as never).map((n) => n.props.name);
    const mount = async (props: { waitingLabel?: string; forceCollapsed?: boolean } = {}) => {
      await act(async () => {
        root = create(<SubagentsTrack colors={colors} host={host} chatId="chat-1" subagents={subagents} compact={false} {...props} />);
      });
    };
    const layout = async (width: number) => {
      const column = root!.root.find((n) => typeof n.props.onLayout === "function");
      await act(async () => {
        column.props.onLayout({ nativeEvent: { layout: { width, height: 40, x: 0, y: 0 } } });
      });
    };
    const mode = () => {
      const [hint] = hintsIn();
      if (!hint) return "none";
      return hint.findAllByType("Text" as never).length > 0 ? "text" : "ring";
    };
    const shape = () => ({
      mode: mode(),
      ring: root!.root.findAllByType("StatusWaitingRing" as never).length,
      summary: textContent(root!.root).includes("1 subagent"),
      chevron: iconNames().some((name) => name === "ChevronUp" || name === "ChevronDown"),
    });

    it("adds nothing when the parent is not waiting", async () => {
      await mount();
      await layout(900);
      expect(shape()).toEqual({ mode: "none", ring: 0, summary: true, chevron: true });
      expect(root!.root.findAllByType("Pressable" as never)[0]!.props.accessibilityLabel).toBe("1 subagent · working · Show subagents");
    });

    it("drops from text to the bare ring to nothing as the column narrows, always keeping the pill's summary and chevron", async () => {
      await mount({ waitingLabel: WAITING });
      expect(shape()).toEqual({ mode: "ring", ring: 1, summary: true, chevron: true });
      const seen: Record<number, ReturnType<typeof shape>> = {};
      for (const width of [900, 440, 439, 320, 168, 167, 128]) {
        await layout(width);
        seen[width] = shape();
      }
      expect(seen[900]).toEqual({ mode: "text", ring: 1, summary: true, chevron: true });
      expect(seen[440]!.mode).toBe("text");
      expect(seen[439]!.mode).toBe("ring");
      expect(seen[320]!.mode).toBe("ring");
      expect(seen[168]!.mode).toBe("ring");
      expect(seen[167]).toEqual({ mode: "none", ring: 0, summary: true, chevron: true });
      expect(seen[128]).toEqual({ mode: "none", ring: 0, summary: true, chevron: true });
      await layout(900);
      expect(mode()).toBe("text");
      expect(hintsIn()[0]!.findAllByType("Text" as never)[0]!.props.children).toBe(WAITING);
    });

    it("keeps the pill pressable at every width and names the waiting state in the collapsed and expanded labels", async () => {
      await mount({ waitingLabel: WAITING });
      for (const width of [900, 320, 128]) {
        await layout(width);
        const pill = root!.root.findAllByType("Pressable" as never)[0]!;
        expect(pill.props.accessibilityLabel).toBe(`1 subagent · working · ${WAITING} · Show subagents`);
      }
      await act(async () => {
        root!.root.findAllByType("Pressable" as never)[0]!.props.onPress();
      });
      for (const width of [900, 320, 128]) {
        await layout(width);
        const header = root!.root.findAllByType("Pressable" as never)[0]!;
        expect(header.props.accessibilityLabel).toBe(`1 subagent · working · ${WAITING} · Hide subagents`);
        expect(shape().summary).toBe(true);
        expect(iconNames()).toContain("ChevronDown");
      }
    });

    it("sizes the expanded header's hint by the same widths", async () => {
      await mount({ waitingLabel: WAITING });
      await act(async () => {
        root!.root.findAllByType("Pressable" as never)[0]!.props.onPress();
      });
      const header = () => root!.root.findAllByType("Pressable" as never)[0]!;
      await layout(900);
      expect(header().findAllByType("StatusWaitingRing" as never)).toHaveLength(1);
      expect(header().findAll((n) => n.props["aria-hidden"] === true)[0]!.findAllByType("Text" as never)).toHaveLength(1);
      await layout(200);
      expect(header().findAllByType("StatusWaitingRing" as never)).toHaveLength(1);
      expect(header().findAllByType("Text" as never).map((n) => n.props.children)).not.toContain(WAITING);
      await layout(150);
      expect(header().findAllByType("StatusWaitingRing" as never)).toHaveLength(0);
    });

    it("shows the hint on the collapsed line while forceCollapsed", async () => {
      await mount({ waitingLabel: WAITING, forceCollapsed: true });
      await layout(320);
      expect(shape()).toEqual({ mode: "ring", ring: 1, summary: true, chevron: true });
      await layout(140);
      expect(shape()).toEqual({ mode: "none", ring: 0, summary: true, chevron: true });
    });
  });

  it("shows only the collapsed pill while forceCollapsed, then restores the expanded list", async () => {
    const subagents = [makeChild("sub-1", { title: "Worker", status: "running" })];
    const view = (forceCollapsed?: boolean) => (
      <SubagentsTrack colors={colors} host={host} chatId="chat-1" subagents={subagents} compact={false} forceCollapsed={forceCollapsed} />
    );
    await act(async () => {
      root = create(view());
    });
    await act(async () => {
      root!.root.findAllByType("Pressable" as never)[0]!.props.onPress();
    });
    expect(textContent(root!.root)).toContain("Worker");
    expect(root!.root.findAllByType("ScrollView" as never)).toHaveLength(1);

    await act(async () => {
      root!.update(view(true));
    });
    expect(root!.root.findAllByType("ScrollView" as never)).toHaveLength(0);
    expect(textContent(root!.root)).toBe("1 subagent · working");
    expect(root!.root.findAllByType("Pressable" as never)).toHaveLength(1);

    await act(async () => {
      root!.root.findAllByType("Pressable" as never)[0]!.props.onPress();
    });
    expect(root!.root.findAllByType("ScrollView" as never)).toHaveLength(0);

    await act(async () => {
      root!.update(view(false));
    });
    expect(root!.root.findAllByType("ScrollView" as never)).toHaveLength(1);
    expect(textContent(root!.root)).toContain("Worker");
  });

  it("collapses again when chatId changes", async () => {
    const subagents = [makeChild("sub-1", { title: "Worker", status: "running" })];

    await act(async () => {
      root = create(
        <SubagentsTrack colors={colors} host={host} chatId="chat-1" subagents={subagents} compact={false} />,
      );
    });
    await act(async () => {
      root!.root.findAllByType("Pressable" as never)[0]!.props.onPress();
    });
    expect(textContent(root!.root)).toContain("Worker");

    await act(async () => {
      root!.update(
        <SubagentsTrack colors={colors} host={host} chatId="chat-2" subagents={subagents} compact={false} />,
      );
    });
    expect(textContent(root!.root)).not.toContain("Worker");
    expect(textContent(root!.root)).toContain("1 subagent · working");
  });

  it("shows a toast when stopping fails and omits Open affordances when navigation is unavailable", async () => {
    mocked.stopAgent.mockRejectedValueOnce(new Error("Host offline"));
    const subagents = [makeChild("sub-1", { title: "Worker", status: "running" })];

    await act(async () => {
      root = create(
        <SubagentsTrack colors={colors} host={host} chatId="chat-1" subagents={subagents} compact={true} />,
      );
    });
    await act(async () => {
      root!.root.findAllByType("Pressable" as never)[0]!.props.onPress();
    });

    const arrowIcons = root!.root.findAll((node) => node.type === ("Icon" as never) && node.props.name === "ArrowUpRight");
    expect(arrowIcons).toHaveLength(0);

    const stopButton = root!.root.find((node) => node.props.accessibilityLabel === "Stop subagent");
    await act(async () => {
      await stopButton.props.onPress();
    });
    expect(mocked.toastError).toHaveBeenCalledWith("Host offline");
  });
});
