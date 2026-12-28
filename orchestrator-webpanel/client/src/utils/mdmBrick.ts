// The MDM brick lives on the server side, where POST /mdm/brick builds the same
// nodes for scripts: one catalogue, one code generator.
export * from '../../../server/src/domain/mdm/catalog';
export * from '../../../server/src/domain/mdm/brick';
