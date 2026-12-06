const misnamedPath = 'VariableDeclarator[id.type="Identifier"][init.type="NewExpression"][init.callee.name="Path"]:not([id.name=/(?:Path|Paths|Dir|Dirs)$/])';

export const runtimeRestrictions = [
    {
        message: 'Request with axios and validateStatus: null, then check the status; fetch does not reject on an HTTP error, so its error page is read as data.',
        selector: 'CallExpression[callee.name="fetch"], MemberExpression[object.name=/^(?:Bun|globalThis)$/][property.name="fetch"]',
    },
    {
        message: 'Hash with @kikiutils/shared/crypto-hash (cryptoSha256 and others), so every script hashes one way.',
        selector: String.raw`ImportDeclaration[source.value=/^(?:node:)?crypto$/] > ImportSpecifier[imported.name=/^(?:createHash|hash)$/]`,
    },
    {
        message: 'Resolve paths from import.meta.dir; the working directory depends on where the script was started, and changing it affects imported modules.',
        selector: 'MemberExpression[object.name="process"][property.name=/^(?:chdir|cwd)$/]',
    },
    {
        message: 'Log through the logger from @kikiutils/scripts-kit/logger, so every script shares one output format.',
        selector: 'MemberExpression[object.name="console"]',
    },
    {
        message: 'Name a module-level Path after what it points to: ...Path for a file, ...Dir for a directory.',
        selector: [
            'Program > VariableDeclaration',
            'Program > ExportNamedDeclaration > VariableDeclaration',
        ].map((declaration) => `${declaration} > ${misnamedPath}`).join(', '),
    },
];
