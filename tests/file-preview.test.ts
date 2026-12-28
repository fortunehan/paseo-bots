import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatControls } from "../server/chat-controls";
import { chatFilePreviewKind, readChatFilePreview } from "../server/file-preview";
import { fakeHost, makeBot } from "./helpers";

let base: string;
let workspace: string;
let cwd: string;
let outside: string;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "bots-file-preview-"));
  workspace = join(base, "workspace");
  cwd = join(base, "cwd");
  outside = join(base, "outside");
  await Promise.all([mkdir(join(workspace, "drafts"), { recursive: true }), mkdir(cwd, { recursive: true }), mkdir(outside, { recursive: true })]);
  await writeFile(join(workspace, "drafts", "report.md"), "# Report\n\nDone.");
  await writeFile(join(cwd, "page.html"), "<h1>Hi</h1>");
  await writeFile(join(outside, "secret.md"), "# Secret");
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const roots = () => ({ workspaceDirectory: workspace, cwd });

describe("readChatFilePreview", () => {
  it("reads Markdown as text and HTML as base64 under the workspace folder or the working directory", async () => {
    const md = await readChatFilePreview(join(workspace, "drafts", "report.md"), roots());
    expect(md).toMatchObject({ kind: "markdown", name: "report.md", text: "# Report\n\nDone.", size: 15, workspacePath: "drafts/report.md" });
    const html = await readChatFilePreview(join(cwd, "page.html"), roots());
    expect(html.kind).toBe("html");
    expect(Buffer.from(html.base64!, "base64").toString("utf8")).toBe("<h1>Hi</h1>");
    expect(html.workspacePath).toBe(join(cwd, "page.html"));
  });

  it("describes other files without reading them", async () => {
    await writeFile(join(workspace, "clip.bin"), Buffer.alloc(64));
    const other = await readChatFilePreview(join(workspace, "clip.bin"), roots(), 16);
    expect(other).toMatchObject({ kind: "other", name: "clip.bin", size: 64 });
    expect(other.text).toBeUndefined();
    expect(other.base64).toBeUndefined();
  });

  it("refuses paths outside the chat's folders, relative paths and .. escapes", async () => {
    await expect(readChatFilePreview(join(outside, "secret.md"), roots())).rejects.toThrow(/outside/);
    await expect(readChatFilePreview(`${workspace}/../outside/secret.md`, roots())).rejects.toThrow(/outside/);
    await expect(readChatFilePreview(`${workspace}/drafts/../drafts/report.md`, roots())).rejects.toThrow(/outside/);
    await expect(readChatFilePreview("drafts/report.md", roots())).rejects.toThrow(/absolute/);
    await expect(readChatFilePreview(workspace, roots())).rejects.toThrow(/outside/);
    await expect(readChatFilePreview(join(workspace, "drafts", "report.md"), { workspaceDirectory: null, cwd: null })).rejects.toThrow(/outside/);
  });

  it("refuses symlinked files and files behind a symlinked folder", async () => {
    await symlink(join(outside, "secret.md"), join(workspace, "link.md"));
    await symlink(outside, join(workspace, "linked-dir"));
    await symlink(join(workspace, "drafts", "report.md"), join(workspace, "inside-link.md"));
    await expect(readChatFilePreview(join(workspace, "link.md"), roots())).rejects.toThrow(/symbolic link/);
    await expect(readChatFilePreview(join(workspace, "linked-dir", "secret.md"), roots())).rejects.toThrow(/symbolic link/);
    await expect(readChatFilePreview(join(workspace, "inside-link.md"), roots())).rejects.toThrow(/symbolic link/);
  });

  it("refuses directories, missing files and files over the size limit", async () => {
    await mkdir(join(workspace, "folder.md"));
    await expect(readChatFilePreview(join(workspace, "folder.md"), roots())).rejects.toThrow(/regular file/);
    await expect(readChatFilePreview(join(workspace, "missing.md"), roots())).rejects.toThrow(/not found/);
    await writeFile(join(workspace, "big.pdf"), Buffer.alloc(2048));
    await expect(readChatFilePreview(join(workspace, "big.pdf"), roots(), 1024)).rejects.toThrow(/larger than/);
    await expect(readChatFilePreview(join(workspace, "big.pdf"), roots(), 2048)).resolves.toMatchObject({ kind: "pdf", size: 2048 });
  });

  it("names the preview kinds by extension", () => {
    expect(["a.md", "a.MARKDOWN", "a.html", "a.HTM", "a.pdf", "a.ts", "README"].map(chatFilePreviewKind))
      .toEqual(["markdown", "markdown", "html", "html", "pdf", "other", "other"]);
  });
});

describe("bots.chat.file-preview", () => {
  function handler(agent: { cwd: string; workspaceId: string } | null, directory: string | null) {
    const host = fakeHost([makeBot({ id: "bot-1", name: "Inbox" })]);
    vi.spyOn(host, "botIdOf").mockImplementation(async (id) => (id.startsWith("chat") ? "bot-1" : null));
    host.attach({
      agents: { ref: () => ({ refresh: async () => (agent ? { agent } : null) }) },
      workspaces: { ref: () => ({ refresh: async () => (directory ? { workspaceDirectory: directory } : null) }) },
    } as never);
    const daemon = { rename: vi.fn(), clearAttention: vi.fn(), deleteAgent: vi.fn(), configureAgent: vi.fn() };
    const handlers = new Map<string, (input: never) => Promise<unknown>>();
    new ChatControls(host, daemon as never, null).register({ handle: ((contract: { name: string }, fn: (input: never) => Promise<unknown>) => handlers.set(contract.name, fn)) as never });
    return handlers.get("bots.chat.file-preview")!;
  }

  it("reads under the folders the daemon reports for the chat's agent and refuses other agents", async () => {
    const read = handler({ cwd, workspaceId: "ws-1" }, workspace);
    await expect(read({ agentId: "chat-1", path: join(workspace, "drafts", "report.md") } as never)).resolves.toMatchObject({ kind: "markdown" });
    await expect(read({ agentId: "chat-1", path: join(cwd, "page.html") } as never)).resolves.toMatchObject({ kind: "html" });
    await expect(read({ agentId: "chat-1", path: join(outside, "secret.md") } as never)).rejects.toThrow(/outside/);
    await expect(read({ agentId: "other", path: join(workspace, "drafts", "report.md") } as never)).rejects.toThrow(/bot chats/);
  });

  it("refuses when the daemon doesn't know the chat", async () => {
    const read = handler(null, workspace);
    await expect(read({ agentId: "chat-1", path: join(workspace, "drafts", "report.md") } as never)).rejects.toThrow(/not available/);
  });
});
