const misnamedPath = 'VariableDeclarator[id.type="Identifier"][init.type="NewExpression"][init.callee.name="Path"]:not([id.name=/(?:Path|Paths|Dir|Dirs)$/])';

export const runtimeRestrictions = [
    {
        message: 'Throw an Error that says what failed and what to do next; exiting hides the cause and skips the finally blocks still pending.',
        selector: [
            'CallExpression[callee.object.name="process"][callee.property.name="exit"]',
            'AssignmentExpression[left.object.name="process"][left.property.name="exitCode"]',
            'ImportDeclaration[source.value=/^(?:node:)?process$/] > ImportSpecifier[imported.name="exit"]',
        ].join(', '),
    },
    {
        message: 'Request with axios and validateStatus: null, then check the status; fetch does not reject on an HTTP error, so its error page is read as data.',
        selector: 'CallExpression[callee.name="fetch"], MemberExpression[object.name=/^(?:Bun|globalThis)$/][property.name="fetch"]',
    },
    {
        message: 'Set validateStatus: null and check the status yourself, so a failed request is reported in terms of what the script was doing instead of as a generic AxiosError.',
        selector: 'CallExpression:matches([callee.name="axios"], [callee.object.name="axios"][callee.property.name=/^(?:create|delete|get|head|options|patch|patchForm|post|postForm|put|putForm|request)$/]):not(:has(Property[key.name="validateStatus"]))',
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
        message: 'Look up a home directory with os.userInfo().homedir, or write it out; HOME still names the caller\'s under sudo -E or a preserved environment.',
        selector: [
            String.raw`ImportDeclaration[source.value=/^(?:node:)?os$/] > ImportSpecifier[imported.name="homedir"]`,
            'MemberExpression[property.name="homedir"]:not([object.type="CallExpression"])',
            'MemberExpression[property.name="HOME"]:matches([object.object.name="process"], [object.object.name="Bun"])[object.property.name="env"]',
        ].join(', '),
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
