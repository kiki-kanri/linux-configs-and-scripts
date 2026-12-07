/**
 * The block these scripts own inside a file that others also edit, such as ~/.bashrc. The markers follow what conda
 * and similar installers write, and let a rerun replace the block where it stands instead of adding a second one.
 * Every such block uses this style.
 */
export function setMarkedBlock(text: string, name: string, body: string) {
    const begin = `# >>> linux-configs-and-scripts: ${name} >>>`;
    const end = `# <<< linux-configs-and-scripts: ${name} <<<`;
    const block = `${begin}\n${body.trim()}\n${end}\n`;
    const beginIndex = text.indexOf(begin);
    if (beginIndex === -1) return `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}\n${block}`;
    const endIndex = text.indexOf(end, beginIndex);
    if (endIndex === -1) throw new Error(`The "${begin}" block has no closing "${end}" line.`);
    return `${text.slice(0, beginIndex)}${block}${text.slice(endIndex + end.length + 1)}`;
}
