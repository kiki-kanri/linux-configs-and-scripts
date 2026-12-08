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
        message: 'Call execa as a template; the checks on its commands only read templates.',
        selector: `CallExpression:matches([callee.name=${execaTag}], [callee.callee.name=${execaTag}])[arguments.1.type="ArrayExpression"]`,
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
        message: 'Pass arguments in an execa template instead of running through a shell, which reinterprets them.',
        selector: 'CallExpression > ObjectExpression > Property[key.name="shell"]:not([value.value=false])',
    },
];
