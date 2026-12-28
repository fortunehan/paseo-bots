import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { basename, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { CHAT_FILE_PREVIEW_MAX_BYTES } from "../shared/rpc";

export type ChatFilePreviewKind = "markdown" | "html" | "pdf" | "other";

export type ChatFilePreview = {
  path: string;
  name: string;
  size: number;
  kind: ChatFilePreviewKind;
  text?: string;
  base64?: string;
  workspacePath: string;
};

/** The folders a chat's file links may be read from, as the daemon reports them for the chat's agent. */
export type ChatFileRoots = { workspaceDirectory: string | null; cwd: string | null };

const KINDS: Record<string, ChatFilePreviewKind> = {
  ".md": "markdown",
  ".markdown": "markdown",
  ".mdx": "markdown",
  ".html": "html",
  ".htm": "html",
  ".pdf": "pdf",
};

export function chatFilePreviewKind(path: string): ChatFilePreviewKind {
  return KINDS[extname(path).toLowerCase()] ?? "other";
}

function inside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

/**
 * Reads a file a chat linked to. The path must be absolute, without `..`, and name a regular file under the
 * workspace folder or working directory; no part of it below that folder may be a symlink. Markdown, HTML
 * and PDF files over `limit` are refused; other files are only described, never read.
 */
export async function readChatFilePreview(path: string, roots: ChatFileRoots, limit = CHAT_FILE_PREVIEW_MAX_BYTES): Promise<ChatFilePreview> {
  if (!isAbsolute(path) || path.includes("\0")) throw new Error("Only absolute file paths can be previewed.");
  if (path.split(/[\\/]/).includes("..")) throw new Error("The file is outside this chat's folders.");
  const target = resolve(path);
  const candidates = [roots.workspaceDirectory, roots.cwd]
    .filter((root): root is string => typeof root === "string" && isAbsolute(root))
    .map((root) => resolve(root));
  const root = candidates.find((candidate) => inside(candidate, target));
  if (!root) throw new Error("The file is outside this chat's folders.");

  let current = root;
  for (const part of relative(root, target).split(sep)) {
    current = resolve(current, part);
    const info = await lstat(current).catch((error: unknown) => {
      if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") throw new Error(`File not found: ${path}`);
      throw error;
    });
    if (info.isSymbolicLink()) throw new Error("Files behind a symbolic link are not previewed.");
  }

  let file;
  try {
    file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
  } catch (error) {
    if (errorCode(error) === "ELOOP") throw new Error("Files behind a symbolic link are not previewed.");
    if (errorCode(error) === "ENOENT") throw new Error(`File not found: ${path}`);
    throw error;
  }
  try {
    const info = await file.stat();
    if (!info.isFile()) throw new Error("Only regular files can be previewed.");
    // A folder on the way could have been swapped for a link after the checks above.
    if (!inside(await realpath(root), await realpath(target))) throw new Error("The file is outside this chat's folders.");
    const workspaceRoot = roots.workspaceDirectory && isAbsolute(roots.workspaceDirectory) ? resolve(roots.workspaceDirectory) : null;
    const preview: ChatFilePreview = {
      path: target,
      name: basename(target),
      size: info.size,
      kind: chatFilePreviewKind(target),
      workspacePath: workspaceRoot && inside(workspaceRoot, target) ? relative(workspaceRoot, target).split(sep).join("/") : target,
    };
    if (preview.kind === "other") return preview;
    if (info.size > limit) throw new Error(`The file is larger than ${Math.round(limit / (1024 * 1024))} MB.`);
    // The file may grow after stat. Read at most limit + 1 bytes even then.
    const buffer = Buffer.alloc(Math.min(info.size + 1, limit + 1));
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > limit || offset > info.size) throw new Error("The file changed while it was being read.");
    const bytes = buffer.subarray(0, offset);
    if (preview.kind === "markdown") return { ...preview, size: offset, text: bytes.toString("utf8") };
    return { ...preview, size: offset, base64: bytes.toString("base64") };
  } finally {
    await file.close();
  }
}
