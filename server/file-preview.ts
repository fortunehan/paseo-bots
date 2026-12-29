import { constants, realpath as realpathCallback } from "node:fs";
import { lstat, open, stat } from "node:fs/promises";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { basename, extname, isAbsolute, relative, resolve, sep } from "node:path";
import { CHAT_FILE_PREVIEW_MAX_BYTES } from "../shared/rpc";

export type ChatFilePreviewKind = "markdown" | "html" | "pdf" | "other" | "excluded";

export type ChatFilePreview = {
  path: string;
  name: string;
  size?: number;
  kind: ChatFilePreviewKind;
  text?: string;
  base64?: string;
  workspacePath: string;
};

/**
 * What the preview never reads, even under an allowed root. Matched against the file's real path and the
 * path as linked, case-insensitively.
 */
export const PREVIEW_EXCLUSIONS = {
  /** Folders under the home directory, with everything inside them. */
  homeDirectories: [".ssh", ".aws", ".gnupg", ".kube", ".config", ".docker", "Library/Keychains"],
  /** Any path segment with one of these names. */
  segments: ["secrets"],
  /** File names; `*` matches any run of characters. */
  fileNames: [
    ".env", ".env.*", "*.pem", "*.key", "*.p12", "*.pfx", "*.crt", "id_rsa*", "id_ed25519*", "id_ecdsa*",
    "credentials", ".credentials.json", "*.credentials.json", "keys.txt", "api_keys.txt", ".netrc", ".npmrc", ".pypirc",
  ],
} as const;

const EXCLUDED_NAME = new RegExp(
  `^(?:${PREVIEW_EXCLUSIONS.fileNames.map((name) => name.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*")).join("|")})$`,
  // `s`: a `*` also matches line separators, which file names may contain.
  "is",
);

function segments(path: string): string[] {
  return path.split(/[\\/]+/).filter(Boolean);
}

/** True when `path` (absolute) falls under one of `PREVIEW_EXCLUSIONS`, with `home` the home directory. */
export function isExcludedPreviewPath(path: string, home: string): boolean {
  const parts = segments(path);
  const name = parts[parts.length - 1] ?? "";
  if (EXCLUDED_NAME.test(name)) return true;
  if (parts.some((part) => PREVIEW_EXCLUSIONS.segments.some((segment) => segment.toLowerCase() === part.toLowerCase()))) return true;
  const homeParts = segments(home).map((part) => part.toLowerCase());
  const lower = parts.map((part) => part.toLowerCase());
  if (homeParts.length === 0 || !homeParts.every((part, index) => lower[index] === part)) return false;
  const below = lower.slice(homeParts.length);
  return PREVIEW_EXCLUSIONS.homeDirectories.some((directory) => {
    const dir = segments(directory.toLowerCase());
    return dir.every((part, index) => below[index] === part);
  });
}

/** The roots a chat's file links may be read from: the home directory and /tmp (with its real path). */
export function defaultPreviewRoots(): { roots: string[]; home: string } {
  return { roots: [homedir(), "/tmp"], home: homedir() };
}

export type ChatFilePreviewOptions = {
  roots: readonly string[];
  home: string;
  /** The chat's workspace folder, for the path Paseo's file panel takes; never widens what can be read. */
  workspaceDirectory?: string | null;
  limit?: number;
};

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

/**
 * `path` is `root` or below it, compared exactly. Callers pass real paths, which carry each name's case on
 * disk, so a case-sensitive volume's `/x/HOME` is never taken for `/x/Home`.
 */
export function isWithinPath(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | null)?.code;
}

const notFound = (path: string) => new Error(`File not found: ${path}`);
const outside = () => new Error("Only files in your home folder or /tmp can be previewed.");
const linked = () => new Error("Files behind a symbolic link are not previewed.");
const notRegular = () => new Error("Only regular files can be previewed.");

/** The OS realpath, which also gives each name its case on disk (`/TMP/A.md` → `/private/tmp/a.md`). */
const nativeRealpath = promisify(realpathCallback.native);

async function realOrNull(path: string): Promise<string | null> {
  return nativeRealpath(path).catch(() => null);
}

const entryId = (info: { dev: number; ino: number }) => `${info.dev}:${info.ino}`;

/** The symbolic links on each root's own path, the root included, as lstat identities. */
async function rootPathLinks(roots: readonly string[]): Promise<Set<string>> {
  const links = new Set<string>();
  for (const root of roots) {
    let current = "/";
    for (const part of segments(root)) {
      current = resolve(current, part);
      const info = await lstat(current).catch(() => null);
      if (!info) break;
      if (info.isSymbolicLink()) links.add(entryId(info));
    }
  }
  return links;
}

/**
 * Reads a file a chat linked to. The path must be absolute, without `..`, and name a regular file whose real
 * path is under one of `roots` (compared by real path, so `/tmp` and `/private/tmp` are the same place). No
 * symbolic link is followed below a root. Excluded files are named but never opened. Markdown, HTML and PDF
 * files over `limit` are refused; other files are only described, never read.
 */
export async function readChatFilePreview(path: string, options: ChatFilePreviewOptions): Promise<ChatFilePreview> {
  const limit = options.limit ?? CHAT_FILE_PREVIEW_MAX_BYTES;
  if (!isAbsolute(path) || path.includes("\0")) throw new Error("Only absolute file paths can be previewed.");
  if (segments(path).includes("..")) throw outside();
  const target = resolve(path);
  const roots = options.roots.filter((root) => isAbsolute(root)).map((root) => resolve(root));

  const realTarget = await realOrNull(target);
  if (!realTarget) throw notFound(path);
  const realRoots = (await Promise.all(roots.map(realOrNull))).filter((root): root is string => root !== null);
  if (!realRoots.some((root) => root !== realTarget && isWithinPath(root, realTarget))) throw outside();

  // A symbolic link on the way is allowed only if it is the very directory entry that already sits on a
  // configured root's own path (/tmp -> /private/tmp, also reached as /TMP), compared by lstat dev/ino. A
  // link someone made elsewhere is refused even when it points at the same place.
  const trusted = await rootPathLinks(roots);
  const parts = segments(target);
  let current = target.startsWith("/") ? "/" : "";
  for (const [index, part] of parts.entries()) {
    current = index === 0 && !target.startsWith("/") ? `${part}${sep}` : resolve(current, part);
    const info = await lstat(current).catch((error: unknown) => {
      if (errorCode(error) === "ENOENT" || errorCode(error) === "ENOTDIR") throw notFound(path);
      throw error;
    });
    const last = index === parts.length - 1;
    if (info.isSymbolicLink() && (last || !trusted.has(entryId(info)))) throw linked();
    if (last && info.isDirectory()) throw notRegular();
    if (last && !info.isFile()) throw notRegular();
  }

  const realHome = (await realOrNull(options.home)) ?? options.home;

  const realWorkspace = options.workspaceDirectory && isAbsolute(options.workspaceDirectory) ? await realOrNull(options.workspaceDirectory) : null;
  const base = {
    path: target,
    name: basename(target),
    kind: chatFilePreviewKind(target),
    workspacePath: realWorkspace && realWorkspace !== realTarget && isWithinPath(realWorkspace, realTarget)
      ? relative(realWorkspace, realTarget).split(sep).join("/")
      : target,
  };
  if (isExcludedPreviewPath(realTarget, realHome) || isExcludedPreviewPath(target, options.home)) {
    return { ...base, kind: "excluded" };
  }

  let file;
  try {
    // Non-blocking, so a FIFO swapped in after the checks above can't hold the open.
    file = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (errorCode(error) === "ELOOP") throw linked();
    if (errorCode(error) === "ENOENT") throw notFound(path);
    throw error;
  }
  try {
    const info = await file.stat();
    if (!info.isFile()) throw notRegular();
    // The open file must be the one whose real path was checked.
    const checked = await stat(realTarget).catch(() => null);
    if (!checked || checked.dev !== info.dev || checked.ino !== info.ino) throw new Error("The file changed while it was being checked.");
    const preview: ChatFilePreview = { ...base, size: info.size };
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
