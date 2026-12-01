/**
 * What each tool is called in the steps panel and on an Approve card: plain
 * words for what Adonis is doing. The labels are each tool definition's
 * `stepLabel` (TOOL_STEP_LABELS, @/lib/assistant/tools), handed to the client
 * by the page (ToolLabelsProvider). A tool without one is shown with its name
 * in words ("list_social_posts" becomes "List social posts"); chats saved by an
 * older page hold the label itself, which passes through unchanged.
 */

export type ToolLabels = Readonly<Record<string, string>>;

export function toolLabel(name: string, labels: ToolLabels): string {
  // Own keys only: "constructor" or "toString" must not read Object.prototype.
  if (Object.hasOwn(labels, name)) return labels[name];
  if (!name.includes("_")) return name;
  const words = name.replace(/_+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
