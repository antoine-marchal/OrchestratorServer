import { parse } from '@babel/parser';

// Parse proposals as .mts modules without evaluating user or provider code.
// The runtime strips types and supplies these two bindings itself.
export function validateBackend(code: string) {
  let ast;
  try {
    ast = parse('let input, output;\n' + code, {
      sourceType: 'module',
      plugins: [['typescript', { disallowAmbiguousJSXLike: true }]],
    });
  } catch (error) {
    if (/Identifier '(input|output)' has already been declared/.test((error as Error).message)) {
      throw new Error('Backend JS already supplies input and output. Do not redeclare them.');
    }
    throw new Error('Backend JS expects an ESM script with injected input and output. ' +
      (error as Error).message.replace(/\((\d+):(\d+)\)$/, (_, line, col) => '(' + (Number(line) - 1) + ':' + col + ')'));
  }

  type Tree = Record<string, unknown> & { type?: string; name?: string };
  function visit(value: unknown, parent?: Tree, key?: string) {
    if (Array.isArray(value)) { value.forEach(child => visit(child, parent, key)); return; }
    if (!value || typeof value !== 'object') return;
    const node = value as Tree;
    if (!node.type) return;
    switch (node.type) {
      case 'TSEnumDeclaration': case 'TSModuleDeclaration': case 'TSParameterProperty':
      case 'TSImportEqualsDeclaration': case 'TSExportAssignment': case 'TSNamespaceExportDeclaration':
      case 'Decorator':
        throw new Error('Backend JS supports erasable TypeScript only. Avoid enums, namespaces, parameter properties, decorators and CommonJS imports.');
      case 'Identifier': {
        // Ignore property names such as options.require and { require: false }.
        const property = !parent?.computed && (key === 'property' || key === 'key');
        if (!property && (node.name === 'require' || node.name === 'createRequire' || node.name === 'exports' ||
          (node.name === 'module' && key === 'object'))) {
          throw new Error('Backend JS uses ESM. Replace require and module.exports with import or await import(), and assign the result to output.');
        }
      }
    }
    for (const [field, child] of Object.entries(node)) {
      if (field !== 'loc' && field !== 'extra' && field !== 'comments') visit(child, node, field);
    }
  }
  visit(ast.program);
}
