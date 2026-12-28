// Every operation of the MDM API, as the MDM brick offers it. One entry per
// route: what it does, its inputs, where each input goes, and what comes back.
// The brick's form and its generated code are both driven by this list.
//
// Pure data, shared with the editor (client/src/utils/mdmBrick.ts): no import here.

export type MdmParamKind =
  | 'text' | 'number' | 'boolean' | 'json' | 'choice'
  // offered from the MDM model; "Id" kinds send the identifier, the others the code or name
  | 'system' | 'systemId' | 'state' | 'relation' | 'entityId' | 'lifecycle' | 'contract' | 'subscription'
  | 'context' | 'org' | 'space' | 'role';

export interface MdmParamDef {
  key: string;
  label: string;
  kind: MdmParamKind;
  /** path: replaces {key}; raw: the value IS the body; attrs: `a.<attribute>` filters. */
  in: 'path' | 'query' | 'body' | 'raw' | 'attrs';
  required: boolean;
  help?: string;
  options?: readonly string[];
  /** Expression proposed when the action is chosen. */
  suggest?: string;
}

export interface MdmActionDef {
  id: string;
  group: string;
  label: string;
  /** Route as the MDM documents it: `GET /records/:id`. */
  verb: string;
  method: string;
  /** Path template under /api/v1; {key} is replaced by a param. */
  path: string;
  help: string;
  /** What the API key must be allowed to do. */
  right: string;
  params: MdmParamDef[];
  /** Entity code: sent in the query or the body, or only used to offer states and relations. */
  entity?: 'query' | 'body' | 'pick';
  needsEntity: boolean;
  /** The answer is a golden record, or holds one in `record`. */
  returns?: 'record' | 'translation';
  /** Property of the answer holding the rows; `paged` ones can be read to the end. */
  list?: string;
  paged?: boolean;
  /** Items the MDM may refuse one by one while answering 200. */
  refusals?: 'iam' | 'bulk' | 'ids';
  /** Attribute mapping and write rules (upsert, bulk). */
  attributes?: boolean;
  /** Nothing brings back what it removes. */
  destructive?: boolean;
}

type Opt = Partial<Omit<MdmParamDef, 'key' | 'label' | 'kind' | 'in'>>;
const param = (where: MdmParamDef['in'], required: boolean) => (key: string, label: string, kind: MdmParamKind = 'text', o: Opt = {}): MdmParamDef =>
  ({ key, label, kind, in: where, required, ...o });
const P = param('path', true), Q = param('query', false), QR = param('query', true), B = param('body', false), BR = param('body', true);
const RAW = (label: string, help: string): MdmParamDef => ({ key: 'body', label, kind: 'json', in: 'raw', required: true, help });

const GOLDEN = P('id', 'Golden id', 'text', { suggest: 'item._mdm?.goldenId ?? item.goldenId ?? item.id' });
const LOCAL: Opt = { suggest: 'item.id' };
const LIMIT = Q('limit', 'Max results', 'number', { help: '100 by default, 1000 at most' });
const OFFSET = Q('offset', 'Skip the first', 'number');
const SINCE = Q('since', 'Changed since', 'text', { help: 'ISO date' });
const NULLS = 'The expression null resets it; empty keeps it.';

const METHOD = /^(\w+) (.*)$/;
type Extra = Partial<Pick<MdmActionDef, 'path' | 'entity' | 'needsEntity' | 'returns' | 'list' | 'paged' | 'refusals' | 'attributes' | 'destructive'>>;
function act(id: string, label: string, verb: string, right: string, help: string, params: MdmParamDef[] = [], x: Extra = {}): Omit<MdmActionDef, 'group'> {
  const [, method, route] = METHOD.exec(verb)!;
  return { id, label, verb, method, path: route.slice(1).replace(/:(\w+)/g, '{$1}'), help, right, params, needsEntity: false, ...x };
}
const group = (name: string, actions: Omit<MdmActionDef, 'group'>[]): MdmActionDef[] => actions.map(a => ({ ...a, group: name }));

const READ = 'read on the record', WRITE = 'write on the record', MANAGE = 'manage on the record';
const RECORD_FILTERS = [
  Q('q', 'Text (label, local id, golden id)'), Q('state', 'State', 'state'), Q('system', 'Known in system', 'system'),
  { key: 'where', label: 'Attribute filters', kind: 'json', in: 'attrs', required: false, help: 'One value per attribute: { "material": "Ti-6Al-4V" }' } as MdmParamDef,
  Q('quality', 'Quality', 'choice', { options: ['errors', 'warnings', 'clean'] }), Q('context', 'Intersection', 'context'), SINCE,
];
const UPSERT_PARAMS = [
  B('system', 'Source system', 'system', { help: 'Empty: an edit made in the name of the API key, not of a system' }),
  B('localId', 'Local id in that system', 'text', { ...LOCAL, help: 'Identifier of the object in the source system. Needed with a system' }),
  B('url', 'Address in that system', 'text', { help: 'Link shown on the golden record' }),
  B('state', 'Lifecycle state', 'state', { help: 'At creation, then on every update sent by the system that masters the state' }),
  B('context', 'Intersection', 'context', { help: `ORGANISATION.SPACE. ${NULLS}` }),
  B('master', 'Master of this record', 'system', { help: `Instead of the one of the entity. ${NULLS}` }),
  B('id', 'Golden id', 'text', { help: 'To update a known golden record directly' }),
];
const KIND = P('kind', 'Kind', 'choice', { options: ['systems', 'entities', 'relations', 'lifecycles', 'contracts'] });
const IAM_KIND = P('kind', 'Kind', 'choice', { options: ['orgs', 'spaces', 'roles'] });
const ID = (label: string, o: Opt = {}) => P('id', label, 'text', { suggest: 'item._id', ...o });
const MDM_ROLE: Opt = { options: ['admin', 'architect', 'steward', 'viewer'] };
const SOURCES = Q('sources', 'Graphs', 'text', { help: 'Separated by commas; mdm is the live graph' });

export const MDM_ACTIONS: MdmActionDef[] = [
  ...group('Golden records', [
    act('upsert', 'Upsert record', 'POST /records/upsert', WRITE,
      'Create or update the golden record seen from a source system. Matches by golden id, local id, then match keys; only attributes the system is authoritative for are written.',
      UPSERT_PARAMS, { entity: 'body', needsEntity: true, returns: 'record', attributes: true }),
    act('bulk', 'Upsert a whole list', 'POST /records/bulk', WRITE,
      'The same upsert for every element of the input list, in one call per 5000 elements. A refused element does not stop the others.',
      UPSERT_PARAMS, { entity: 'body', needsEntity: true, attributes: true, refusals: 'bulk', list: 'results' }),
    act('resolve', 'Resolve local id', 'GET /records/resolve', READ, 'Find the golden record behind an identifier of a system.',
      [QR('system', 'System', 'system'), QR('localId', 'Local id', 'text', LOCAL)], { entity: 'query', needsEntity: true, returns: 'record' }),
    act('translate', 'Translate id between systems', 'GET /records/translate', READ, 'Turn the identifier of an object in one system into its identifier in another (e.g. 3DX → ERP).',
      [QR('from', 'From system', 'system'), QR('localId', 'Local id in the source system', 'text', LOCAL), QR('to', 'To system', 'system')],
      { entity: 'query', needsEntity: true, returns: 'translation' }),
    act('get', 'Read golden record', 'GET /records/:id', READ, 'Read a golden record from its golden id: its attributes, and _mdm with its state, identifiers and links.', [GOLDEN], { path: 'records/{id}?format=public', returns: 'record' }),
    act('details', 'Read record with its history', 'GET /records/:id', READ, 'One golden record with its history, open issues, inbound links and what the key may do on it.', [GOLDEN]),
    act('search', 'Search records', 'GET /records', READ, 'List golden records, newest change first, filtered by text, state, system, attribute or intersection.',
      [...RECORD_FILTERS, LIMIT, OFFSET], { entity: 'query', needsEntity: true, list: 'records', paged: true }),
    act('transition', 'Change lifecycle state', 'POST /records/:id/transition', 'transition on the record',
      'Move a golden record to another lifecycle state (checked against the transitions and their required attributes). Refused when a master system drives the state.',
      [GOLDEN, BR('to', 'Target state', 'state'), B('comment', 'Comment')], { path: 'records/{id}/transition?format=public', entity: 'pick', returns: 'record' }),
    act('xref', 'Add cross-reference', 'POST /records/:id/xrefs', WRITE, 'Record the identifier a system gave to a golden record (after creating it there, for instance).',
      [GOLDEN, BR('system', 'System', 'system'), BR('localId', 'Local id', 'text', LOCAL), B('url', 'URL in that system')], { path: 'records/{id}/xrefs?format=public', returns: 'record' }),
    act('xrefDelete', 'Remove cross-reference', 'DELETE /records/:id/xrefs/:key', WRITE, 'Forget the identifier of a golden record in a system.',
      [GOLDEN, P('system', 'System', 'systemId'), P('localId', 'Local id', 'text', LOCAL)], { path: 'records/{id}/xrefs/{system}%3A%3A{localId}?format=public', returns: 'record' }),
    act('link', 'Link or unlink records', 'POST /records/:id/links', WRITE, 'Link two golden records through a relation of the model (the digital thread), or remove that link.',
      [{ ...GOLDEN, label: 'Source golden id' }, BR('relationId', 'Relation', 'relation'), BR('targetId', 'Target golden id', 'text', { suggest: 'item.targetGoldenId' }), B('remove', 'Unlink instead', 'boolean')],
      { path: 'records/{id}/links?format=public', entity: 'pick', returns: 'record' }),
    act('edit', 'Replace attributes', 'PUT /records/:id', WRITE, 'Steward edit: the attributes sent replace all the others. To change only some, use Upsert with the golden id.',
      [GOLDEN, BR('attributes', 'Attributes', 'json')], { path: 'records/{id}' , returns: 'record' }),
    act('governance', 'Set intersection and master', 'PUT /records/:id/governance', MANAGE, 'Attach a golden record to an intersection of the rights matrix, and elect its master system.',
      [GOLDEN, B('context', 'Intersection', 'context', { help: NULLS }), B('master', 'Master system', 'system', { help: NULLS })], { returns: 'record' }),
    act('governanceBulk', 'Attach many records to an intersection', 'POST /records/governance/bulk', MANAGE, 'Attach up to 5000 golden records to one intersection.',
      [BR('ids', 'Golden ids', 'json', { suggest: 'input.map(x => x._mdm?.goldenId ?? x._id)' }), BR('context', 'Intersection', 'context', { help: 'The expression null detaches them' })], { refusals: 'ids' }),
    act('merge', 'Merge duplicates', 'POST /records/merge', 'write and delete on both records', 'The loser gives its identifiers to the winner, then disappears.',
      [BR('winnerId', 'Golden id kept', 'text', { suggest: 'item.winnerId' }), BR('loserId', 'Golden id merged into it', 'text', { suggest: 'item.loserId' })], { path: 'records/merge?format=public', returns: 'record', destructive: true }),
    act('delete', 'Delete record', 'DELETE /records/:id', 'delete on the record', 'Delete a golden record.', [GOLDEN], { destructive: true }),
    act('thread', 'Digital thread', 'GET /records/:id/thread', READ, 'The golden records around this one, links followed in both directions.', [GOLDEN, Q('depth', 'Depth', 'number', { help: '1 to 6, 3 by default' })]),
    act('suggest', 'Autocomplete', 'GET /records/suggest', READ, 'Records whose label, business key or local id looks like a text.', [Q('q', 'Text'), Q('limit', 'Max results', 'number', { help: '500 at most' })],
      { entity: 'query', needsEntity: true, list: 'items' }),
    act('labels', 'Labels of golden ids', 'GET /records/labels', READ, 'Names of up to 200 golden ids.', [QR('ids', 'Golden ids', 'text', { help: 'Separated by commas, or a list' })], { list: 'items' }),
    act('counts', 'Count per entity', 'GET /records/counts', READ, 'Number of golden records of each entity id.'),
    act('facets', 'Count per value', 'GET /records/facets', READ, 'How many records hold each value of a field, under the other filters.',
      [QR('field', 'Field', 'text', { help: 'state, system, quality, context, or a.<attribute>' }), ...RECORD_FILTERS], { entity: 'query', needsEntity: true }),
    act('recompute', 'Check quality again', 'POST /records/quality/recompute', 'governance:write', 'Apply the quality rules again to the records the key may write.', [], { entity: 'query' }),
  ]),
  ...group('People and rights', [
    act('iamImport', 'Import people and rights (PnO)', 'POST /iam/import', 'admin, or the import right for that system',
      'Upsert people, organisations, spaces and their roles on behalf of a system. What another system masters is refused and listed.', [
        B('system', 'On behalf of', 'system', { help: 'Empty: the system of the import right of the key' }),
        B('mode', 'Mode', 'choice', { options: ['merge', 'replace'], help: 'replace: the roles given by this system become exactly the ones sent; merge only adds' }),
        B('pno.organisations', 'Organisations', 'json', { suggest: 'item.organisations', help: '[{ techName, title, type, parentTechName }]' }),
        B('pno.collabspaces', 'Spaces', 'json', { suggest: 'item.collabspaces', help: '[{ techName, title, visibility }]' }),
        B('pno.roles', 'Role definitions', 'json', { help: '[{ techName, title, permissions }]. Administrators only' }),
        B('pno.logins', 'People', 'json', { suggest: 'item.logins', help: '[{ login, displayName, email, enabled }]' }),
        B('pno.grants', 'Roles given', 'json', { suggest: 'item.grants', help: '[{ login, context: "ORGANISATION.SPACE.ROLE" }]' }),
      ], { refusals: 'iam' }),
    act('iamExport', 'Export people and rights', 'GET /iam/export', 'admin', 'The whole repository as a PnO file, ready to import elsewhere.'),
    act('iam', 'Read the matrix', 'GET /iam', 'model:read', 'Organisations, spaces, roles, settings, and what the key may do on each intersection.'),
    act('iamAccess', 'Rights of a login', 'GET /iam/access/:login', 'admin', 'What a login may do on each intersection, inheritance included.', [P('login', 'Login', 'text', { suggest: 'item.login' })]),
    act('grant', 'Give a role', 'POST /iam/grants', 'admin', 'Give one role on one intersection.',
      [BR('login', 'Login', 'text', { suggest: 'item.login' }), BR('org', 'Organisation', 'org'), BR('space', 'Space', 'space'), BR('role', 'Role', 'role')]),
    act('revoke', 'Remove a role', 'DELETE /iam/grants/:id', 'admin', 'Remove one role by its grant id. Update login does it without the id.', [ID('Grant id')], { destructive: true }),
    act('iamSettings', 'Matrix settings', 'PUT /iam/settings', 'admin', 'Elected master system, and whether roles go down the organisation tree.',
      [B('masterSystemId', 'Master system', 'system', { help: NULLS }), B('inheritOrgs', 'Roles go down the tree', 'boolean')]),
    act('iamCreate', 'Create organisation, space or role', 'POST /iam/:kind', 'admin', 'Add an organisation, a space or a role.', [IAM_KIND, RAW('Item', '{ "name": "ENGINEERING", "title": "Engineering", "parent": "ACME" }')]),
    act('iamUpdate', 'Change organisation, space or role', 'PUT /iam/:kind/:name', 'admin', 'Change one. Its technical name does not change.', [IAM_KIND, P('name', 'Technical name', 'text', { suggest: 'item.name' }), RAW('Item', 'The whole item')]),
    act('iamDelete', 'Delete organisation, space or role', 'DELETE /iam/:kind/:name', 'admin', 'Delete one, while nothing uses it.', [IAM_KIND, P('name', 'Technical name', 'text', { suggest: 'item.name' })], { destructive: true }),
    act('users', 'List logins', 'GET /users', 'admin', 'Logins with their roles, filtered.', [
      Q('q', 'Text (login, name, email)'), Q('role', 'MDM role', 'choice', MDM_ROLE), Q('keys', 'API keys', 'choice', { options: ['with', 'none'] }), Q('org', 'Has a role on organisation', 'org'), Q('space', 'Has a role on space', 'space'),
      Q('matrixRole', 'Role on the matrix', 'role'), SINCE, LIMIT, OFFSET], { list: 'items', paged: true }),
    act('user', 'Read login', 'GET /users/:id', 'admin', 'One login with its roles on the matrix.', [ID('Login id')]),
    act('userCreate', 'Create login', 'POST /users', 'admin', 'Create a login, with its roles. It signs in with Kerberos or an API key.', [
      BR('login', 'Login', 'text', { suggest: 'item.login' }), BR('role', 'MDM role', 'choice', MDM_ROLE), B('displayName', 'Name'), B('email', 'Email'), B('masterSystemId', 'Master system', 'system'),
      B('importSystemId', 'May import for', 'system'), B('grants', 'Roles', 'json', { help: '{ "add": [{ "org", "space", "role" }], "remove": [] }' })]),
    act('userUpdate', 'Update login', 'PATCH /users/:id', 'admin', 'Change a login. Only what is filled in changes; Roles gives and removes roles.', [
      ID('Login id'), B('enabled', 'Can sign in', 'boolean'), B('role', 'MDM role', 'choice', MDM_ROLE), B('displayName', 'Name'), B('email', 'Email'), B('masterSystemId', 'Master system', 'system', { help: NULLS }),
      B('importSystemId', 'May import for', 'system', { help: NULLS }), B('grants', 'Roles', 'json', { help: '{ "add": [{ "org", "space", "role" }], "remove": [] }' })]),
    act('userDelete', 'Delete login', 'DELETE /users/:id', 'admin', 'Delete a login with its roles and its keys. Prefer closing it with Update login.', [ID('Login id')], { destructive: true }),
    act('keyCreate', 'Create API key', 'POST /users/:id/apikeys', 'admin', 'Create an API key. It comes back once, in rawKey: this output is kept with the execution, so restrict who reads it.',
      [ID('Login id'), BR('label', 'Label'), B('expiresAt', 'Expires', 'text', { help: 'ISO date' })]),
    act('keyDelete', 'Revoke API key', 'DELETE /users/:id/apikeys/:keyId', 'admin', 'Revoke an API key at once.', [ID('Login id'), P('keyId', 'Key id')], { destructive: true }),
    act('overrides', 'List role overrides', 'GET /role-overrides', 'admin', 'MDM roles forced on Orchestrator or single sign-on logins.'),
    act('overrideSet', 'Force the role of a login', 'PUT /role-overrides/:login', 'admin', 'Force an MDM role on an Orchestrator or single sign-on login.', [P('login', 'Login', 'text', { suggest: 'item.login' }), BR('role', 'MDM role', 'choice', MDM_ROLE)]),
    act('overrideDelete', 'Remove a role override', 'DELETE /role-overrides/:login', 'admin', 'The login gets its own role back.', [P('login', 'Login', 'text', { suggest: 'item.login' })], { destructive: true }),
  ]),
  ...group('Model', [
    act('model', 'Read the whole model', 'GET /model', 'model:read', 'Systems, entities, relations, lifecycles and contracts in one call.'),
    act('modelList', 'List a kind', 'GET /model/:kind', 'model:read', 'Every item of a kind.', [KIND]),
    act('modelGet', 'Read an item', 'GET /model/:kind/:id', 'model:read', 'One item of the model.', [KIND, ID('Item id')]),
    act('modelUsages', 'What uses an item', 'GET /model/:kind/:id/usages', 'model:read', 'What refers to it: read before deleting.', [KIND, ID('Item id')]),
    act('modelCreate', 'Create an item', 'POST /model/:kind', 'model:write', 'Create a system, entity, relation, lifecycle or contract.', [KIND, RAW('Item', '{ "name": "ERP", "code": "ERP", "kind": "ERP" }')]),
    act('modelUpdate', 'Replace an item', 'PUT /model/:kind/:id', 'model:write', 'Send the item you read, with its revision: refused if someone changed it since.', [KIND, ID('Item id'), RAW('Item', 'The whole item, with its revision')]),
    act('modelDelete', 'Delete an item', 'DELETE /model/:kind/:id', 'model:write', 'Delete an item nothing uses.', [KIND, ID('Item id')], { destructive: true }),
    act('entitySchema', 'JSON Schema of an entity', 'GET /model/entities/:id/schema', 'model:read', 'To check a payload before sending it.', [P('id', 'Entity', 'entityId')]),
    act('contractSchema', 'JSON Schema of a contract', 'GET /model/contracts/:id/schema', 'model:read', 'Schema of the payload exchanged under a contract.', [P('id', 'Contract', 'contract')]),
    act('modelExport', 'Export the model', 'GET /model/export', 'model:read', 'The model as one file, without the records.'),
    act('modelImport', 'Import a model', 'POST /model/import', 'model:write', 'Items with the same id are replaced.', [RAW('Model file', 'What Export the model returned')]),
    act('modelSample', 'Load the sample model', 'POST /model/sample', 'admin', 'Load the sample model, for a test instance.'),
    act('modelPosition', 'Place an item on its canvas', 'PATCH /model/:kind/:id/position', 'model:write', 'Move an item on its diagram.', [KIND, ID('Item id'), BR('x', 'X', 'number'), BR('y', 'Y', 'number')]),
    act('layout', 'Read a canvas layout', 'GET /model/layouts/:view', 'model:read', 'Pinned ends of the lines of a canvas.', [P('view', 'Canvas')]),
    act('layoutAnchor', 'Pin a line of a canvas', 'PUT /model/layouts/:view/anchors/:edgeId', 'model:write', 'Pin the ends of a line; the expression null frees them.', [P('view', 'Canvas'), P('edgeId', 'Line id'), B('source', 'Start', 'json', { help: '{ "side": "r", "offset": 0.5 }' }), B('target', 'End', 'json')]),
  ]),
  ...group('Governance and events', [
    act('issues', 'List issues', 'GET /governance/issues', 'records:read', 'Quality, authority and duplicate issues, open ones by default.', [
      Q('status', 'Status', 'choice', { options: ['open', 'resolved', 'ignored', 'all'] }), Q('kind', 'Kind', 'choice', { options: ['quality', 'authority', 'conflict', 'duplicate'] }), Q('entityId', 'Entity', 'entityId'),
      Q('severity', 'Severity', 'choice', { options: ['error', 'warning'] }), Q('attribute', 'Attribute'), Q('q', 'Text'), SINCE, LIMIT, OFFSET], { list: 'issues', paged: true }),
    act('issueFacets', 'Count issues per value', 'GET /governance/issues/facets', 'records:read', 'How many issues hold each value of a field.', [QR('field', 'Field', 'choice', { options: ['status', 'kind', 'entityId', 'severity', 'attribute'] }), Q('status', 'Status', 'choice', { options: ['open', 'resolved', 'ignored', 'all'] })]),
    act('issueUpdate', 'Resolve or ignore an issue', 'PATCH /governance/issues/:id', MANAGE, 'Close an issue, or open it again.', [ID('Issue id'), BR('status', 'Status', 'choice', { options: ['resolved', 'ignored', 'open'] }), B('resolution', 'Comment')]),
    act('stats', 'Key figures', 'GET /governance/stats', 'model:read', 'The figures of the overview.'),
    act('findings', 'Model checks', 'GET /governance/findings', 'model:read', 'Model checks that fail.'),
    act('matrix', 'Authority matrix', 'GET /governance/matrix', 'model:read', 'Which system masters which entity and attribute.'),
    act('events', 'List events', 'GET /governance/events', 'model:read', 'Events, with their deliveries.', [
      Q('type', 'Type', 'text', { help: 'record.created, record.state_changed…' }), Q('entityCode', 'Entity code'), Q('actor', 'Made by'), Q('recordId', 'Golden id'), Q('delivery', 'Delivery', 'choice', { options: ['ok', 'failed', 'none'] }), SINCE, LIMIT, OFFSET],
      { list: 'items', paged: true }),
    act('eventFacets', 'Count events per value', 'GET /governance/events/facets', 'model:read', 'How many events hold each value of a field.', [QR('field', 'Field', 'choice', { options: ['type', 'entityCode', 'actor', 'delivery'] })]),
    act('eventReplay', 'Deliver an event again', 'POST /governance/events/:id/replay', 'subscriptions:write', 'Send an event again to its subscribers.', [ID('Event id')]),
    act('audit', 'Read the audit log', 'GET /governance/audit', 'model:read', 'Who changed what. Rights and MCP calls: administrators only.', [Q('kind', 'Kind'), Q('action', 'Action'), Q('actor', 'Made by'), Q('targetId', 'Target id'), Q('q', 'Text'), SINCE, LIMIT, OFFSET], { list: 'items', paged: true }),
    act('auditFacets', 'Count audit lines per value', 'GET /governance/audit/facets', 'model:read', 'How many lines hold each value of a field.', [QR('field', 'Field', 'choice', { options: ['kind', 'action', 'actor'] })]),
    act('subscriptions', 'List subscriptions', 'GET /governance/subscriptions', 'model:read', 'Subscriptions, without their tokens and secrets.'),
    act('subscribe', 'Create a subscription', 'POST /governance/subscriptions', 'subscriptions:write', 'Push events to a flow or a webhook. It sends only what the login of the key may read.', [
      BR('name', 'Name'), B('enabled', 'Enabled', 'boolean'), BR('eventTypes', 'Event types', 'json', { help: '["record.created", "record.state_changed"]' }), B('entityIds', 'Entity ids', 'json', { help: 'Empty: every entity' }),
      B('states', 'States', 'json', { help: '["RELEASED"]' }), B('skipSourceSystemId', 'Not the changes made by', 'systemId'), BR('target', 'Target', 'json', { help: '{ "type": "orchestrator-trigger", "token": "…" }, { "type": "orchestrator-flow", "flowId": "…" } or { "type": "webhook", "url": "https://…" }' })]),
    act('subscriptionUpdate', 'Change a subscription', 'PUT /governance/subscriptions/:id', 'subscriptions:write', 'A token or secret left out is kept.', [P('id', 'Subscription', 'subscription'), RAW('Subscription', 'The whole subscription')]),
    act('unsubscribe', 'Delete a subscription', 'DELETE /governance/subscriptions/:id', 'subscriptions:write', 'Stop pushing its events.', [P('id', 'Subscription', 'subscription')], { destructive: true }),
  ]),
  ...group('Knowledge graph', [
    act('graphQuery', 'Ask the graph', 'GET /graph/query', 'model:read', 'What is around a question, as text for a language model.', [QR('q', 'Question', 'text', { suggest: 'item.question' }), SOURCES, Q('mode', 'Walk', 'choice', { options: ['bfs', 'dfs'] }), Q('depth', 'Depth', 'number'), Q('budget', 'Tokens at most', 'number')]),
    act('graphPath', 'Shortest path', 'GET /graph/path', 'model:read', 'Shortest path between two nodes.', [QR('from', 'From'), QR('to', 'To'), SOURCES]),
    act('graphExplain', 'Explain a node', 'GET /graph/explain', 'model:read', 'One node and its neighbours.', [QR('node', 'Node'), SOURCES, Q('budget', 'Tokens at most', 'number')]),
    act('graphGods', 'Most connected nodes', 'GET /graph/gods', 'model:read', 'The nodes most others depend on.', [Q('n', 'How many', 'number'), SOURCES]),
    act('graphExport', 'Export the graph', 'GET /graph/export', 'model:read', 'graph.json of the live graph, as the key sees it.'),
    act('graphStatus', 'Graph status', 'GET /graph/status', 'model:read', 'Size of the live graph.'),
    act('graphSources', 'List added graphs', 'GET /graph/sources', 'model:read', 'Graphs added from code or documents.'),
    act('graphSourceCreate', 'Add a graph', 'POST /graph/sources', 'admin', 'Declare a graph, then load or build it.', [BR('slug', 'Short name'), BR('name', 'Name'), BR('kind', 'From', 'choice', { options: ['upload', 'folder'] }), B('path', 'Folder on the MDM server'), B('context', 'Intersection', 'context')]),
    act('graphSourceUpdate', 'Change an added graph', 'PUT /graph/sources/:id', 'admin', 'Change its name, folder or intersection.', [ID('Graph id'), RAW('Graph', 'The whole declaration')]),
    act('graphSourceLoad', 'Load graph.json', 'PUT /graph/sources/:id/graph', 'admin', 'Load the graph.json made by graphify.', [ID('Graph id'), RAW('graph.json', 'Its content')]),
    act('graphSourceBuild', 'Build an added graph', 'POST /graph/sources/:id/build', 'admin', 'Run graphify on the folder. It goes on after the answer: follow its status in List added graphs.', [ID('Graph id')]),
    act('graphSourceDelete', 'Remove an added graph', 'DELETE /graph/sources/:id', 'admin', 'Remove a graph.', [ID('Graph id')], { destructive: true }),
  ]),
  ...group('MCP endpoints', [
    act('mcpEndpoints', 'List MCP endpoints', 'GET /mcp/endpoints', 'mcp:use', 'Endpoints the key can open, and their tools.', [], { list: 'items' }),
    act('mcpCall', 'Call an MCP tool', 'POST /mcp/endpoints/:id/call', 'mcp:use, and a role on its intersection', 'Call one tool of an endpoint, as an assistant would.', [ID('Endpoint id', { suggest: undefined }), BR('tool', 'Tool'), BR('args', 'Arguments', 'json', { suggest: '{}' })]),
    act('mcpCreate', 'Create an MCP endpoint', 'POST /mcp/endpoints', 'mcp:write', 'Create an endpoint for AI assistants.', [RAW('Endpoint', '{ "slug": "parts", "name": "Parts", "builtins": ["whoami"], "tools": [] }')]),
    act('mcpUpdate', 'Change an MCP endpoint', 'PUT /mcp/endpoints/:id', 'mcp:write', 'A secret left out is kept.', [ID('Endpoint id'), RAW('Endpoint', 'The whole endpoint')]),
    act('mcpDelete', 'Delete an MCP endpoint', 'DELETE /mcp/endpoints/:id', 'mcp:write', 'Delete an endpoint.', [ID('Endpoint id')], { destructive: true }),
  ]),
  ...group('Orchestrator seen from the MDM', [
    act('flows', 'Flows and their contracts', 'GET /orchestrator/flows', 'model:read', 'Flows, with the contracts each one implements.', [], { list: 'flows' }),
    act('flowRuns', 'Runs of a flow', 'GET /orchestrator/flows/:id/executions', 'model:read', 'Latest runs of a flow.', [ID('Flow id'), Q('limit', 'Max results', 'number', { help: '100 at most' })]),
    act('flowRun', 'Run a flow', 'POST /orchestrator/flows/:id/execute', 'flows:run', 'Run a flow without input, through the MDM.', [ID('Flow id')]),
    act('flowContracts', 'Link a flow to contracts', 'PUT /orchestrator/flows/:id/contracts', 'model:write', 'Say which contracts a flow implements.', [ID('Flow id'), BR('contractIds', 'Contract ids', 'json')]),
    act('contractRuns', 'Runs under a contract', 'GET /orchestrator/contracts/:id/runs', 'model:read', 'Latest runs of the flows of a contract.', [P('id', 'Contract', 'contract')]),
    act('orchStatus', 'Connection status', 'GET /orchestrator/status', 'model:read', 'Does the MDM reach Orchestrator, and is it signed in there.'),
    act('orchSettings', 'Read the connection', 'GET /orchestrator/settings', 'model:read', 'Connection settings, without the key.'),
    act('orchSettingsSet', 'Change the connection', 'PUT /orchestrator/settings', 'admin', 'Address and key the MDM uses to call Orchestrator.', [RAW('Settings', '{ "baseUrl": "…", "uiUrl": "…" }')]),
  ]),
  ...group('Assistant', [
    act('aiChat', 'Ask the assistant', 'POST /ai/chat', 'ai:use', 'Ask a question about the model. It may propose changes (actions), applied only by Apply proposed changes.',
      [BR('messages', 'Messages', 'json', { suggest: "[{ role: 'user', content: item.question }]" }), B('focus', 'Focus', 'text')]),
    act('aiApply', 'Apply proposed changes', 'POST /ai/apply', 'model:write', 'Apply the changes proposed by the assistant.', [BR('actions', 'Changes', 'json', { suggest: 'item.actions' })]),
    act('aiStatus', 'Assistant status', 'GET /ai/status', 'ai:use', 'Language model and connection in use.'),
    act('aiSettings', 'Read the assistant settings', 'GET /ai/settings', 'ai:use', 'Settings, without the token.'),
    act('aiSettingsSet', 'Change the assistant settings', 'PUT /ai/settings', 'admin', 'Connection of the assistant to a language model.', [RAW('Settings', '{ "mode": "orchestrator" }')]),
    act('aiModels', 'Models offered', 'POST /ai/models', 'admin', 'Models offered by an OpenAI-compatible address.', [BR('baseUrl', 'Address')]),
  ]),
  ...group('Other', [
    act('ping', 'Is the MDM up', 'GET /ping', 'none', 'Its version and its storage.'),
    act('me', 'Who am I', 'GET /auth/me', 'none', 'Login of the key, its role, permissions and rights on each intersection.'),
    act('authConfig', 'How people sign in', 'GET /auth/config', 'none', 'Sign-in mode of this MDM.'),
    { ...act('call', 'Any API call', 'GET /…', 'depends on the route', 'For a route this list does not have, for instance on a newer MDM. The full reference is in the MDM: Settings, Integration API.', [
      { key: 'method', label: 'Method', kind: 'choice', in: 'path', required: true, options: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] },
      { key: 'path', label: 'Path', kind: 'text', in: 'path', required: true, help: 'Under /api/v1, with its query: records/counts' },
      { key: 'body', label: 'Body', kind: 'json', in: 'raw', required: false },
    ]), verb: 'any route' },
  ]),
];

/** Routes the brick leaves out on purpose: signing in with a password or a proxy, which an API key replaces, and the MCP protocol itself. */
export const MDM_ROUTES_LEFT_OUT = ['POST /auth/login', 'POST /auth/refresh', 'GET /authProxy', 'GET /authProxy/config', 'POST /mcp/:slug'];

/** What the browser relay forwards. Sign-in routes never are. */
export const MDM_RELAY_ROOTS = ['records', 'model', 'iam', 'users', 'role-overrides', 'governance', 'graph', 'mcp', 'orchestrator', 'ai', 'ping'];
