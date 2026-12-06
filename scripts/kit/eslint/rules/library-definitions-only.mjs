const libraryStatements = [
    'ClassDeclaration',
    'ExportAllDeclaration',
    'ExportDefaultDeclaration',
    'ExportNamedDeclaration',
    'FunctionDeclaration',
    'ImportDeclaration',
    'TSDeclareFunction',
    'TSEnumDeclaration',
    'TSInterfaceDeclaration',
    'TSModuleDeclaration',
    'TSTypeAliasDeclaration',
    'VariableDeclaration',
].join(', ');

export const libraryDefinitionsOnly = {
    meta: {
        schema: [],
        type: 'problem',
    },
    create: (context) => ({
        [`Program > :not(${libraryStatements})`]: (node) => context.report({
            message: 'Library files only declare and export; importing one must not run code. Move statements into the entry file.',
            node,
        }),
    }),
};
