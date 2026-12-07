/** Puts text on the User's clipboard; nothing is sent anywhere. */
export type CopyText = (text: string) => Promise<void>;

export const copyInBrowser: CopyText = async (text) => {
  // Without a secure context the browser has no clipboard API; say so instead of throwing a TypeError.
  if (!navigator.clipboard) throw new Error('This browser does not let the page copy text.');
  await navigator.clipboard.writeText(text);
};
