import { z } from "zod";
import { StateGraph, END } from "@langchain/langgraph";
import { loadDocuments } from "../ingestion/loaders.js";
import { splitDocuments } from "../ingestion/splitters.js";
import { generateEmbeddings } from "../ingestion/embeddings.js";
import { storeEmbeddings } from "../ingestion/store.js";
import type { Document } from "@langchain/core/documents";
import type { LoadedDocument } from "../ingestion/loaders.js"; // Import LoadedDocument

interface Checkpoint {
  v: number;
  ts: string;
  channelValues: Record<string, unknown>;
  channelVersions: Record<string, number>;
  versionsSeen: Record<string, Record<string, number>>;
}

type RunnableConfig = Record<string, unknown>;

type ConfigurableFieldSpec = {
  id: string;
  annotation: any;
  name: string | null;
  description: string | null;
  default: any;
  isShared?: boolean;
  dependencies: string[] | null;
};

class MemorySaver {
  at = "end_of_run" as "end_of_run";
  storage = new Map<string, Checkpoint>();

  get configSpecs(): ConfigurableFieldSpec[] {
    return [];
  }

  get(config: RunnableConfig): Checkpoint | undefined {
    return this.storage.get(JSON.stringify(config));
  }

  put(config: RunnableConfig, checkpoint: Checkpoint): void {
    this.storage.set(JSON.stringify(config), checkpoint);
  }
}

// Zod schema for the graph state
const graphStateSchema = z.object({
  filePaths: z.array(z.string()),
  fileHashes: z.record(z.string()).optional(),
  sourceNames: z.record(z.string()).optional(),
  documents: z.array(
    z.object({
      id: z.string(),
      pageContent: z.string(),
      metadata: z.record(z.unknown()).optional(),
    })
  ).optional(),
  chunks: z.array(z.object({
    id: z.string(),
    pageContent: z.string(),
    metadata: z.record(z.unknown()).optional(),
  })).optional(),
  processedChunks: z.number().optional(),
});

type GraphState = z.infer<typeof graphStateSchema>;

async function load(state: GraphState): Promise<Partial<GraphState>> {
  console.log("---LOADING DOCUMENTS---");
  const documents = await loadDocuments(state.filePaths, {
    fileHashes: state.fileHashes,
    sourceNames: state.sourceNames,
  });
  return { documents };
}

async function split(state: GraphState): Promise<Partial<GraphState>> {
  console.log("---SPLITTING DOCUMENTS---");
  const chunks = await splitDocuments(state.documents as LoadedDocument[]); // No change needed here, but the schema is now correct
  return { chunks };
}

async function embed(state: GraphState): Promise<Partial<GraphState>> {
  console.log("---GENERATING EMBEDDINGS---");
  const chunksWithEmbeddings = await generateEmbeddings(state.chunks as Document[]);
  return { chunks: chunksWithEmbeddings as LoadedDocument[] };
}

async function store(state: GraphState): Promise<Partial<GraphState>> {
  console.log("---STORING EMBEDDINGS---");
  await storeEmbeddings(state.chunks as Document[]);
  return { processedChunks: state.chunks?.length };
}

export function buildIngestionGraph() {
  const workflow = new StateGraph<GraphState>({
    channels: {
      filePaths: { value: null },
      fileHashes: { value: null },
      sourceNames: { value: null },
      documents: { value: null },
      chunks: { value: null },
      processedChunks: { value: null },
    },
  });

  workflow.addNode("load", load);
  workflow.addNode("split", split);
  workflow.addNode("embed", embed);
  workflow.addNode("store", store);

  workflow.setEntryPoint("load");
  workflow.addEdge("load", "split");
  workflow.addEdge("split", "embed");
  workflow.addEdge("embed", "store");
  workflow.addEdge("store", END);

  const checkpointer = new MemorySaver();
  return workflow.compile(checkpointer as any);
}
