import { OpenAIEmbeddings } from "@langchain/openai";
import { openAIRetryOptions } from "../openaiErrors.js";

// Must match the dimension of every existing index (Pinecone is created at 1024).
export const EMBEDDING_DIMENSIONS = 1024;

type EmbeddingsProvider = "openai" | "fake";

function selectedProvider(): EmbeddingsProvider {
  const provider = process.env.EMBEDDINGS_PROVIDER ?? "openai";
  if (provider !== "openai" && provider !== "fake") {
    throw new Error(`Unknown EMBEDDINGS_PROVIDER "${provider}". Use "openai" or "fake".`);
  }
  return provider;
}

// Deterministic but NOT semantic: similar meaning does not give similar vectors.
// Only for tests, and only when EMBEDDINGS_PROVIDER=fake is set explicitly.
export function fakeEmbedding(text: string, dimension = EMBEDDING_DIMENSIONS): number[] {
  const vector = new Array(dimension).fill(0);
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const idx = (code + i) % dimension;
    vector[idx] = (vector[idx] + code) % 1000;
  }
  const norm = Math.sqrt(vector.reduce((sum, value) => sum + value * value, 0)) || 1;
  return vector.map((value) => value / norm);
}

function openAIEmbeddings(): OpenAIEmbeddings {
  if (!process.env.OPENAI_API_KEY) {
    throw new Error("OPENAI_API_KEY is not set. Set it, or set EMBEDDINGS_PROVIDER=fake for tests.");
  }
  return new OpenAIEmbeddings({ modelName: "text-embedding-3-small", dimensions: EMBEDDING_DIMENSIONS, ...openAIRetryOptions() });
}

export async function embedQuery(text: string): Promise<number[]> {
  if (selectedProvider() === "fake") return fakeEmbedding(text);
  return openAIEmbeddings().embedQuery(text);
}

export async function embedDocuments(texts: string[]): Promise<number[][]> {
  if (selectedProvider() === "fake") return texts.map((text) => fakeEmbedding(text));
  return openAIEmbeddings().embedDocuments(texts);
}
