/** What the editor inspector is currently focused on. */
export type Selection =
  | { kind: "segment"; index: number }
  | { kind: "broll"; index: number }
  | { kind: "caption"; segmentId: number }
  | null;

/** Lightweight tenant identity passed from the server page into the editor. */
export interface BusinessProfileSummary {
  businessName: string;
  phone: string;
  website: string;
  location: string;
}
