export const COMPANION_REACT_EVENT = "minaflow:companion-react";

export type CompanionReactionDetail = {
  message?: string;
};

export function triggerCompanionReaction(message?: string): void {
  if (typeof window === "undefined") return;
  const detail: CompanionReactionDetail = { message };
  window.dispatchEvent(new CustomEvent<CompanionReactionDetail>(COMPANION_REACT_EVENT, { detail }));
}

export function subscribeCompanionReactions(
  handler: (detail: CompanionReactionDetail) => void
): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (event: Event) => {
    const custom = event as CustomEvent<CompanionReactionDetail>;
    handler(custom.detail ?? {});
  };
  window.addEventListener(COMPANION_REACT_EVENT, listener);
  return () => window.removeEventListener(COMPANION_REACT_EVENT, listener);
}
