// Test double, selected only with CHAT_PROVIDER=fake. It answers with the first passage it was
// given, cited as [source:0], so any document that reaches the prompt shows up in the answer.
function firstPassage(prompt: string): string {
  const match = prompt.match(/\[source:0\] \([^)]*\)\n([\s\S]*?)(?:\n\n---\n\n|\n\nQuestion:)/);
  return match ? match[1].trim() : "";
}

export function fakeChatModel() {
  const reply = (prompt: string) => {
    const passage = firstPassage(prompt);
    return passage ? `${passage} [source:0]` : "I don't know, Please provide context!";
  };
  return {
    invoke: async (prompt: string) => ({ content: reply(prompt) }),
    stream: async (prompt: string) =>
      (async function* () {
        for (const word of reply(prompt).split(/(?<= )/)) yield { content: word };
      })(),
  };
}
