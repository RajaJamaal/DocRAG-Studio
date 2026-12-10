export type Source = { ref?: number; id?: string; title?: string; page?: number; snippet?: string };
export type AnswerStatus = "answered" | "uncited" | "no_context";

export function sourceLabel(source: Source): string {
  const name = source.title || source.id || `source:${source.ref}`;
  return typeof source.page === "number" ? `${name} p. ${source.page}` : name;
}

// The server only returns sources the answer actually cited and retrieval actually found.
// A marker without a matching source is therefore dropped rather than shown as a citation.
export function formatInlineCitations(content: string, sources: Source[]): string {
  return content.replace(/(?:\s*\[source:\d+\]\s*)+/gi, (group) => {
    const labels = [
      ...new Set(
        Array.from(group.matchAll(/\[source:(\d+)\]/gi))
          .map((match) => sources.find((s) => s.ref === Number(match[1])))
          .filter((s): s is Source => !!s)
          .map((s) => `[${sourceLabel(s)}]`)
      ),
    ];
    const trailing = /\s$/.test(group) ? " " : "";
    return labels.length > 0 ? ` (source: ${labels.join(", ")})${trailing}` : trailing;
  });
}

export function statusNote(status: AnswerStatus | undefined): string | null {
  return status === "uncited" ? "This answer cites no source. Check it before relying on it." : null;
}
