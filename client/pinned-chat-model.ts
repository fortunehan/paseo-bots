import type { BotListUi } from "../shared/bot";
import { chatBucket, orderChats, type ChatBucketInput, type OrderableChat } from "../shared/sidebar";

export const groups = ["needs_input", "running", "attention", "done"] as const;

export function chatCounts(chats: readonly ChatBucketInput[]) {
  const counts = { needs_input: 0, running: 0, attention: 0, done: 0 };
  for (const chat of chats) {
    const bucket = chatBucket(chat);
    const group = bucket === "failed" ? "needs_input" : bucket === "waiting" ? "running" : bucket;
    counts[group]++;
  }
  return counts;
}

export function menuChats<T extends OrderableChat>(chats: readonly T[], botId: string, ui: BotListUi) {
  const remaining = new Map(chats.map((chat) => [chat.id, chat]));
  const pinned: T[] = [];
  for (const pin of ui.pinnedChats) {
    if (pin.botId !== botId) continue;
    const chat = remaining.get(pin.chatId);
    if (chat) pinned.push(chat);
    remaining.delete(pin.chatId);
  }
  const rest = orderChats([...remaining.values()], ui.chatSort, ui.chatOrder[botId]);
  return [...pinned, ...rest].map((chat, index) => ({ chat, pinned: index < pinned.length }));
}
