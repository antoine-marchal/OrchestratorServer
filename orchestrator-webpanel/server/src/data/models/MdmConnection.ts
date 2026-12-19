// An MDM instance this Orchestrator is subscribed to. The MDM brick of the flow
// editor lists these; its generated code calls `url` with the API key stored in
// the Orchestrator secret named `secretName` (`${{ secrets.NAME }}`), so the key
// itself is never kept here nor in the flow.
export interface MdmConnection {
  _id: string;
  name: string;
  /** Base URL of the MDM server, without `/api/v1` (e.g. http://mdm:3950). */
  url: string;
  /** Name of the Orchestrator secret holding an MDM API key; '' forwards the user's own token. */
  secretName: string;
  description: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}
