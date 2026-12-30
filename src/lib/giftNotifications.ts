export const GIFT_MESSAGE_MAX_LENGTH = 200;
export const GIFT_PUSH_MESSAGE_MAX_LENGTH = 120;

export function normalizeGiftMessage(value: unknown): string {
  if (typeof value !== "string") return "";
  return Array.from(value.trim()).slice(0, GIFT_MESSAGE_MAX_LENGTH).join("");
}

export function truncateGiftMessage(value: string, max = GIFT_PUSH_MESSAGE_MAX_LENGTH): string {
  const chars = Array.from(value.trim());
  if (chars.length <= max) return chars.join("");
  return `${chars.slice(0, Math.max(0, max - 1)).join("").trimEnd()}…`;
}

export function formatGiftNotificationBody(
  amount: number,
  currencyEmoji: string,
  message: string
): string {
  const clean = normalizeGiftMessage(message);
  const emoji = currencyEmoji.trim() || "⭐";
  return clean
    ? `Sent you ${amount} ${emoji}: "${clean}"`
    : `Sent you ${amount} ${emoji}!`;
}

export function formatGiftPushBody(
  senderName: string,
  amount: number,
  currencyEmoji: string,
  message: string
): string {
  const clean = truncateGiftMessage(normalizeGiftMessage(message));
  const emoji = currencyEmoji.trim() || "⭐";
  return clean
    ? `${senderName} sent you ${amount} ${emoji}: "${clean}"`
    : `${senderName} sent you ${amount} ${emoji}!`;
}
