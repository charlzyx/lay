import MERMAID_SOURCE from "./mermaid-source";

let sourcePromise: Promise<string> | null = null;

export function mermaidSource(): Promise<string> {
  if (!sourcePromise) {
    sourcePromise = Promise.resolve(MERMAID_SOURCE);
  }
  return sourcePromise;
}
