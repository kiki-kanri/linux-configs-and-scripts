const aptUpdateErrors = 'Pass --error-on=any to apt-get update; without it a failed source still exits 0 and the next install silently uses stale or distribution packages.';
const execaInstead = 'Use execa: Bun Shell is not POSIX sh, and Bun.spawn and node:child_process do not run .cmd shims on Windows.';
// execa itself and the instances bound from it, which by convention are named after it or run.
const execaTag = '/^(?:execa|run)/';

export const executionRestrictions = [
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
        message: aptUpdateErrors,
        selector: 'CallExpression[arguments.0.value="apt-get"] > ArrayExpression:has(> Literal[value="update"]):not(:has(> Literal[value="--error-on=any"]))',
    },
    {
        message: aptUpdateErrors,
        selector: String.raw`TaggedTemplateExpression > TemplateLiteral > TemplateElement[value.raw=/apt-get\s+(?:-\S+\s+)*update(?![^\n]*--error-on=any)/]`,
    },
    {
        message: 'execa templates do not interpret quotes, which become part of the argument; pass a value that contains spaces as an interpolation instead.',
        selector: `TaggedTemplateExpression:matches([tag.name=${execaTag}], [tag.callee.name=${execaTag}]) > TemplateLiteral > TemplateElement[value.raw=/["']/]`,
    },
    {
        message: 'Pass arguments as an array instead of running through a shell, which reinterprets them.',
        selector: 'CallExpression > ObjectExpression > Property[key.name="shell"]:not([value.value=false])',
    },
];
