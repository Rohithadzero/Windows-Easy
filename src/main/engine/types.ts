export interface PdfRequest {
  /** HTML markup to print … */
  html?: string
  /** … or a local file to load (keeps relative images/css working) */
  file?: string
}

/** Things only the Electron main process can do, proxied for the worker. */
export interface Host {
  htmlToPdf(req: PdfRequest): Promise<Buffer>
}

export interface Ctx {
  host: Host
  /** where outputs go; null = next to the input */
  outDir: string | null
  progress(p: number): void
  signal?: AbortSignal
  /** standard folders for Organize: desktop, documents, downloads, pictures, videos, music */
  places?: Partial<Record<string, string>>
}

export interface ItemResult {
  input: string
  outputs: string[]
  error?: string
}
