import type { Document } from "@langchain/core/documents";

export type DocumentLike = {
    id?: string;
    pageContent: string;
    metadata?: Record<string, any>;
    // Higher means more similar. Undefined when the adapter cannot give a comparable score.
    score?: number;
};

export type RetrieverLike = {
    similaritySearch: (query: string, k?: number) => Promise<DocumentLike[]>;
};

export type VectorStoreLike = RetrieverLike & {
    addDocuments: (documents: Document[]) => Promise<void>;
    hasDocument(source: string, hash?: string): Promise<boolean>;
};
