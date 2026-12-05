// Plain JavaScript because ESLint loads it through Node, which does not run TypeScript from node_modules.

const topLevelFunctionCall = 'CallExpression[callee.type=/^(?:Arrow)?FunctionExpression$/]';
const execaInstead = 'Use execa: Bun Shell is not POSIX sh, and Bun.spawn and node:child_process do not run .cmd shims on Windows.';
const restrictions = [
    {
        message: execaInstead,
        selector: String.raw`ImportDeclaration[source.value="bun"] > ImportSpecifier[imported.name=/^(?:\$|spawn|spawnSync)$/]`,
    },
    {
        message: execaInstead,
        selector: 'ImportDeclaration[source.value=/^(?:node:)?child_process$/]',
    },
    {
        message: execaInstead,
        selector: String.raw`MemberExpression[object.name="Bun"][property.name=/^(?:\$|spawn|spawnSync)$/]`,
    },
    {
        message: 'Resolve paths from import.meta.dir; the working directory depends on where the script was started, and changing it affects imported modules.',
        selector: 'MemberExpression[object.name="process"][property.name=/^(?:chdir|cwd)$/]',
    },
    {
        message: 'Pass arguments as an array instead of running through a shell, which reinterprets them.',
        selector: 'CallExpression > ObjectExpression > Property[key.name="shell"]:not([value.value=false])',
    },
    {
        message: 'Write entry code at the top level; top-level await makes an IIFE unnecessary and its rejection unhandled.',
        selector: `Program > ExpressionStatement > ${topLevelFunctionCall}, Program > ExpressionStatement > :matches(AwaitExpression, UnaryExpression) > ${topLevelFunctionCall}`,
    },
    {
        message: 'Log through the logger from @kikiutils/scripts-kit/logger, so every script shares one output format.',
        selector: 'MemberExpression[object.name="console"]',
    },
    {
        message: 'Keep entry files out of imports instead of checking import.meta.main; move shared code to a library file.',
        selector: 'MemberExpression[object.type="MetaProperty"][property.name="main"]',
    },
];

// A separate rule, so these restrictions do not replace the shared config's no-restricted-syntax options.
const plugin = {
    rules: {
        'restricted-syntax': {
            meta: {
                schema: [],
                type: 'problem',
            },
            create: (context) => Object.fromEntries(restrictions.map(({ message, selector }) => [
                selector,
                (node) => context.report({
                    message,
                    node,
                }),
            ])),
        },
    },
};

/**
 * Rules for scripts run by `run.sh`. Pass the globs of the scripts and their libraries.
 *
 * @param {string[]} [files]
 * @returns {import('eslint').Linter.Config[]} The scripts config.
 */
export function createScriptsConfigs(files = ['scripts/**/*.ts']) {
    return [
        {
            name: 'scripts-kit/scripts',
            files,
            plugins: { 'scripts-kit': plugin },
            rules: { 'scripts-kit/restricted-syntax': 'error' },
        },
    ];
}
