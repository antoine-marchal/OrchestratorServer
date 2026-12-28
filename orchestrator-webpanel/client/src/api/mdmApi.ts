// MDM connections — the MDM instances this Orchestrator is subscribed to.
// Used by Settings → MDM and by the editor's MDM brick.
import { apiClient } from './http';

export interface MdmConnection {
  _id: string;
  name: string;
  url: string;
  /** Orchestrator secret holding the MDM API key ('' = forward the user's token). */
  secretName: string;
  description: string;
  createdBy?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface MdmAttribute { name: string; label: string; type: string; required: boolean; enumValues?: string[]; refEntityId?: string | null }
export interface MdmRepresentation {
  systemId: string;
  role: 'master' | 'contributor' | 'consumer';
  localType: string;
  mapping: { attribute: string; localField: string; authoritative: boolean }[];
}
export interface MdmEntity {
  _id: string; code: string; name: string; keyAttribute: string; lifecycleId: string | null;
  attributes: MdmAttribute[];
  representations: MdmRepresentation[];
}
export interface MdmSystem { _id: string; code: string; name: string; parentId: string | null }
export interface MdmLifecycle {
  _id: string; code: string; name: string;
  states: { key: string; label: string; kind: string }[];
  transitions: { key: string; from: string; to: string; label: string }[];
}
export interface MdmRelation { _id: string; name: string; sourceEntityId: string; targetEntityId: string }
export interface MdmNamed { name: string; title: string }
export interface MdmModel {
  connection: MdmConnection;
  systems: MdmSystem[];
  entities: MdmEntity[];
  lifecycles: MdmLifecycle[];
  relations: MdmRelation[];
  // Absent when the key may not read them.
  contracts?: { _id: string; code: string; name: string }[];
  subscriptions?: { _id: string; name: string }[];
  orgs?: MdmNamed[];
  spaces?: MdmNamed[];
  roles?: MdmNamed[];
}

export type MdmConnectionInput = Pick<MdmConnection, 'name' | 'url' | 'secretName' | 'description'>;

export const mdmApi = {
  list: (): Promise<MdmConnection[]> => apiClient.get('/api/v1/mdm/connections'),
  create: (body: MdmConnectionInput): Promise<MdmConnection> => apiClient.post('/api/v1/mdm/connections', body),
  update: (id: string, body: MdmConnectionInput): Promise<MdmConnection> => apiClient.put(`/api/v1/mdm/connections/${id}`, body),
  remove: (id: string): Promise<{ ok: boolean }> => apiClient.delete(`/api/v1/mdm/connections/${id}`),
  /** The MDM model (also the connection test). */
  model: (id: string): Promise<MdmModel> => apiClient.get(`/api/v1/mdm/connections/${id}/model`),
};
