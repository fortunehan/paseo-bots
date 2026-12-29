import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as fsPromises from "node:fs/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatControls } from "../server/chat-controls";
import { chatFilePreviewKind, isExcludedPreviewPath, isWithinPath, PREVIEW_EXCLUSIONS, readChatFilePreview } from "../server/file-preview";
import { CHAT_FILE_PREVIEW_MAX_BYTES } from "../shared/rpc";
import { fakeHost, makeBot } from "./helpers";

// Spy on the reader's open() without changing what it does, to prove excluded files are never opened.
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return { ...actual, open: vi.fn(actual.open) };
});

let base: string;
let home: string;
let tmp: string;
let outside: string;

beforeEach(async () => {
  base = await mkdtemp(join(tmpdir(), "bots-file-preview-"));
  home = join(base, "home");
  tmp = join(base, "tmp");
  outside = join(base, "outside");
  await Promise.all([mkdir(join(home, "project", "drafts"), { recursive: true }), mkdir(tmp, { recursive: true }), mkdir(outside, { recursive: true })]);
  await writeFile(join(home, "project", "drafts", "report.md"), "# Report\n\nDone.");
  await writeFile(join(tmp, "page.html"), "<h1>Hi</h1>");
  await writeFile(join(outside, "secret.md"), "# Secret");
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const options = (extra: { workspaceDirectory?: string | null; limit?: number } = {}) => ({ roots: [home, tmp], home, ...extra });

describe("readChatFilePreview", () => {
  it("reads Markdown as text and HTML as base64 under the home folder or /tmp", async () => {
    const md = await readChatFilePreview(join(home, "project", "drafts", "report.md"), options({ workspaceDirectory: join(home, "project") }));
    expect(md).toMatchObject({ kind: "markdown", name: "report.md", text: "# Report\n\nDone.", size: 15, workspacePath: "drafts/report.md" });
    const html = await readChatFilePreview(join(tmp, "page.html"), options({ workspaceDirectory: join(home, "project") }));
    expect(html.kind).toBe("html");
    expect(Buffer.from(html.base64!, "base64").toString("utf8")).toBe("<h1>Hi</h1>");
    expect(html.workspacePath).toBe(join(tmp, "page.html"));
  });

  it("describes other files without reading them, whatever their size", async () => {
    await writeFile(join(home, "clip.bin"), "");
    await truncate(join(home, "clip.bin"), CHAT_FILE_PREVIEW_MAX_BYTES + 1);
    const other = await readChatFilePreview(join(home, "clip.bin"), options());
    expect(other).toMatchObject({ kind: "other", name: "clip.bin", size: CHAT_FILE_PREVIEW_MAX_BYTES + 1 });
    expect(other.text).toBeUndefined();
    expect(other.base64).toBeUndefined();
  });

  it("refuses paths outside the roots, relative paths and .. escapes", async () => {
    await expect(readChatFilePreview(join(outside, "secret.md"), options())).rejects.toThrow(/home folder or \/tmp/);
    await expect(readChatFilePreview(`${home}/../outside/secret.md`, options())).rejects.toThrow(/home folder or \/tmp/);
    await expect(readChatFilePreview(`${home}/project/../project/drafts/report.md`, options())).rejects.toThrow(/home folder or \/tmp/);
    await expect(readChatFilePreview("project/drafts/report.md", options())).rejects.toThrow(/absolute/);
    await expect(readChatFilePreview(join(home, "project", "drafts", "report.md"), { roots: [], home })).rejects.toThrow(/home folder or \/tmp/);
  });

  it("refuses symlinked files and files behind a symlinked folder, but allows a root that is itself a link", async () => {
    await symlink(join(outside, "secret.md"), join(home, "link.md"));
    await symlink(outside, join(home, "linked-dir"));
    await symlink(join(home, "project", "drafts", "report.md"), join(home, "inside-link.md"));
    // Links that lead out of the roots fail the real-path check first; either way nothing is read.
    await expect(readChatFilePreview(join(home, "link.md"), options())).rejects.toThrow(/symbolic link|home folder or \/tmp/);
    await expect(readChatFilePreview(join(home, "linked-dir", "secret.md"), options())).rejects.toThrow(/symbolic link|home folder or \/tmp/);
    await mkdir(join(tmp, "sub"));
    await writeFile(join(tmp, "sub", "page.html"), "<p>sub</p>");
    await symlink(join(tmp, "sub"), join(home, "tmp-sub"));
    await expect(readChatFilePreview(join(home, "tmp-sub", "page.html"), options())).rejects.toThrow(/symbolic link/);
    await expect(readChatFilePreview(join(home, "inside-link.md"), options())).rejects.toThrow(/symbolic link/);
    // Like /tmp -> /private/tmp: the root is a link, the file below it is not.
    await symlink(tmp, join(base, "tmp-link"));
    await expect(readChatFilePreview(join(base, "tmp-link", "page.html"), { roots: [join(base, "tmp-link")], home })).resolves.toMatchObject({ kind: "html" });
  });

  it("refuses a link made below a root even when it points at a root or above one", async () => {
    await mkdir(join(home, "project", "nested"), { recursive: true });
    // A link to the tmp root itself (the r2 case).
    await symlink(tmp, join(home, "tmp-inside"));
    await expect(readChatFilePreview(join(home, "tmp-inside", "page.html"), options())).rejects.toThrow(/symbolic link/);
    // A link to the home root itself.
    await symlink(home, join(home, "project", "nested", "home-again"));
    await expect(readChatFilePreview(join(home, "project", "nested", "home-again", "project", "drafts", "report.md"), options())).rejects.toThrow(/symbolic link/);
    // A link to the folder above both roots.
    await symlink(base, join(home, "above"));
    await expect(readChatFilePreview(join(home, "above", "tmp", "page.html"), options())).rejects.toThrow(/symbolic link/);
    // The configured link root is still readable, while another link to the same place is not.
    await symlink(tmp, join(base, "tmp-root"));
    await expect(readChatFilePreview(join(base, "tmp-root", "page.html"), { roots: [home, join(base, "tmp-root")], home })).resolves.toMatchObject({ kind: "html" });
    await expect(readChatFilePreview(join(home, "tmp-inside", "page.html"), { roots: [home, join(base, "tmp-root")], home })).rejects.toThrow(/symbolic link/);
  });

  it("refuses directories, the root itself, missing files and readable files over the size limit", async () => {
    await mkdir(join(home, "folder.md"));
    await expect(readChatFilePreview(join(home, "folder.md"), options())).rejects.toThrow(/regular file/);
    await expect(readChatFilePreview(home, options())).rejects.toThrow(/regular file|home folder or \/tmp/);
    await expect(readChatFilePreview(join(home, "missing.md"), options())).rejects.toThrow(/not found/);
    await writeFile(join(home, "big.pdf"), Buffer.alloc(2048));
    await expect(readChatFilePreview(join(home, "big.pdf"), options({ limit: 1024 }))).rejects.toThrow(/larger than/);
    await expect(readChatFilePreview(join(home, "big.pdf"), options({ limit: 2048 }))).resolves.toMatchObject({ kind: "pdf", size: 2048 });
  });

  it.skipIf(process.platform === "win32")("refuses a FIFO at once instead of waiting for a writer", async () => {
    const fifo = join(home, "pipe.md");
    execFileSync("mkfifo", [fifo]);
    const result = readChatFilePreview(fifo, options()).then(() => "read", (error: Error) => error.message);
    const timeout = new Promise((resolve) => setTimeout(() => resolve("still waiting"), 500));
    expect(await Promise.race([result, timeout])).toMatch(/regular file/);
  });

  it("names excluded files without opening them", async () => {
    const files = [
      join(home, ".ssh", "config"),
      join(home, ".AWS", "credentials.md"),
      join(home, "Library", "Keychains", "notes.md"),
      join(home, "project", ".env"),
      join(home, "project", ".env.local"),
      join(home, "project", "Secrets", "plan.md"),
      join(tmp, "server.KEY"),
      join(tmp, "id_ed25519.pub"),
    ];
    for (const file of files) {
      await mkdir(join(file, ".."), { recursive: true });
      await writeFile(file, "do not read");
      const preview = await readChatFilePreview(file, options());
      expect(preview.kind, file).toBe("excluded");
      expect(preview.text, file).toBeUndefined();
      expect(preview.base64, file).toBeUndefined();
      expect(preview.size, file).toBeUndefined();
    }
  });

  it.runIf(process.platform === "darwin")("treats /tmp and /private/tmp, and names in another case, as the same place", async () => {
    const dir = await mkdtemp("/tmp/bots-file-preview-");
    try {
      await writeFile(join(dir, "Report.md"), "# Same");
      const roots = { roots: ["/tmp"], home: "/nonexistent-home" };
      const real = await realpath(dir);
      expect(real.startsWith("/private/tmp/")).toBe(true);
      for (const path of [join(dir, "Report.md"), join(real, "Report.md"), join(dir, "REPORT.MD"), join(real.toUpperCase().replace("/PRIVATE/TMP", "/private/tmp"), "report.md"), join(dir.toUpperCase(), "Report.md")]) {
        await expect(readChatFilePreview(path, roots), path).resolves.toMatchObject({ kind: "markdown", text: "# Same" });
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("never opens a wildcard-excluded file whose name holds a line separator", async () => {
    const opened = vi.mocked(fsPromises.open);
    for (const separator of ["\n", "\r", "\u2028", "\u2029"]) {
      for (const name of [`.env.line${separator}break.md`, `id_rsa${separator}copy.md`, `a${separator}b.pem`]) {
        const file = join(home, name);
        await writeFile(file, "PRIVATE");
        opened.mockClear();
        const preview = await readChatFilePreview(file, options());
        expect(preview.kind, JSON.stringify(name)).toBe("excluded");
        expect(preview.text, JSON.stringify(name)).toBeUndefined();
        expect(opened, JSON.stringify(name)).not.toHaveBeenCalled();
      }
    }
    opened.mockClear();
    await readChatFilePreview(join(home, "project", "drafts", "report.md"), options());
    expect(opened).toHaveBeenCalledTimes(1);
  });

  it("compares roots exactly: /x/Home never admits /x/HOME", () => {
    expect(isWithinPath("/x/Home", "/x/Home/report.md")).toBe(true);
    expect(isWithinPath("/x/Home", "/x/Home")).toBe(true);
    expect(isWithinPath("/x/Home", "/x/HOME/report.md")).toBe(false);
    expect(isWithinPath("/x/Home", "/x/home/report.md")).toBe(false);
    expect(isWithinPath("/x/Home", "/x/House/report.md")).toBe(false);
  });

  it("names the preview kinds by extension", () => {
    expect(["a.md", "a.MARKDOWN", "a.html", "a.HTM", "a.pdf", "a.ts", "README"].map(chatFilePreviewKind))
      .toEqual(["markdown", "markdown", "html", "html", "pdf", "other", "other"]);
  });
});

describe("PREVIEW_EXCLUSIONS", () => {
  const h = "/Users/alice";
  it("excludes the listed home folders and everything below them, in any case", () => {
    for (const dir of PREVIEW_EXCLUSIONS.homeDirectories) {
      expect(isExcludedPreviewPath(`${h}/${dir}/a.md`, h), dir).toBe(true);
      expect(isExcludedPreviewPath(`${h}/${dir.toUpperCase()}/deep/a.md`, h), dir).toBe(true);
    }
    expect(isExcludedPreviewPath(`${h}/project/.ssh-notes.md`, h)).toBe(false);
    expect(isExcludedPreviewPath(`${h}/project/.config/a.md`, h)).toBe(false);
    expect(isExcludedPreviewPath(`${h}/Library/Preferences/a.md`, h)).toBe(false);
    expect(isExcludedPreviewPath("/tmp/.ssh/a.md", h)).toBe(false);
  });

  it("excludes any path with a segment named secrets", () => {
    expect(isExcludedPreviewPath("/tmp/secrets/a.md", h)).toBe(true);
    expect(isExcludedPreviewPath(`${h}/a/SECRETS/b/c.md`, h)).toBe(true);
    expect(isExcludedPreviewPath(`${h}/a/secrets.md`, h)).toBe(false);
  });

  it("excludes key, credential and env file names, in any case", () => {
    const excluded = [
      ".env", ".env.production", "cert.pem", "server.key", "id.p12", "id.pfx", "ca.crt", "id_rsa", "id_rsa.pub", "id_ed25519",
      "id_ecdsa_sk", "credentials", ".credentials.json", "gcp.credentials.json", "keys.txt", "api_keys.txt", ".netrc", ".npmrc", ".pypirc",
      "SERVER.KEY", ".ENV", "Credentials",
    ];
    for (const name of excluded) expect(isExcludedPreviewPath(`/tmp/x/${name}`, h), name).toBe(true);
    const allowed = ["report.md", "env.md", ".envrc", "keys.md", "credentials.md", "my_keys.txt", "pem.md", "keynote.html", "notes.key.md"];
    for (const name of allowed) expect(isExcludedPreviewPath(`/tmp/x/${name}`, h), name).toBe(false);
  });
});

describe("bots.chat.file-preview", () => {
  /** The real BotsHost ownership rules: an unlabeled chat belongs to the bot whose dedicated workspace it runs in. */
  function setup() {
    const ws = join(home, "project");
    const bot = makeBot({ id: "bot-1", name: "Inbox", cwd: ws });
    const host = fakeHost([bot]);
    const agent = { id: "chat-1", labels: {} as Record<string, string>, cwd: ws, workspaceId: "ws-1" };
    const workspace = { id: "ws-1", workspaceDirectory: ws, title: bot.name, background: true };
    host.attach({
      agents: { ref: (id: string) => ({ refresh: async () => (id === agent.id ? { agent } : null) }) },
      workspaces: { ref: () => ({ refresh: async () => workspace }) },
    } as never);
    const daemon = { rename: async () => {}, clearAttention: async () => {}, deleteAgent: async () => {}, configureAgent: async () => {} };
    const chats = new ChatControls(host, daemon as never, null);
    chats.previewRoots = () => ({ roots: [home, tmp], home });
    const handlers = new Map<string, (input: never) => Promise<unknown>>();
    chats.register({ handle: ((contract: { name: string }, fn: (input: never) => Promise<unknown>) => handlers.set(contract.name, fn)) as never });
    const read = (path: string, agentId = agent.id) => handlers.get("bots.chat.file-preview")!({ agentId, path } as never);
    return { bot, host, read, ws };
  }

  it("reads for a bot chat and stops as soon as the chat no longer belongs to the bot", async () => {
    const { bot, host, read, ws } = setup();
    await expect(read(join(ws, "drafts", "report.md"))).resolves.toMatchObject({ kind: "markdown", workspacePath: "drafts/report.md" });
    // Warm the cache other chat actions use, then move the bot off the workspace.
    expect(await host.botIdOf("chat-1")).toBe("bot-1");
    bot.cwd = join(ws, "elsewhere");
    expect(await host.botIdOf("chat-1")).toBe("bot-1");
    await expect(read(join(ws, "drafts", "report.md"))).rejects.toThrow(/bot chats/);
  });

  it("refuses chats the daemon doesn't know and files outside the roots", async () => {
    const { read, ws } = setup();
    await expect(read(join(ws, "drafts", "report.md"), "chat-unknown")).rejects.toThrow(/not available/);
    await expect(read(join(outside, "secret.md"))).rejects.toThrow(/home folder or \/tmp/);
  });
});
