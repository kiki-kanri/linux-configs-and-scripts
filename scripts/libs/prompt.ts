import { Option } from '@commander-js/extra-typings';
import { confirm } from '@kikiutils/scripts-kit/prompt';

interface ResolveYesNoOptions {
    default: boolean;
    message: string;
    /** From a yesNoOption. */
    value: 'no' | 'yes' | undefined;
}

/** The option's value, else the answer on a terminal, else the default. */
export async function resolveYesNo({
    default: defaultAnswer,
    message,
    value,
}: ResolveYesNoOptions) {
    if (value) return value === 'yes';
    if (!process.stdin.isTTY) return defaultAnswer;
    return await confirm({
        default: defaultAnswer,
        message,
    });
}

/** For .addOption(): a wrong value fails when the arguments are parsed, not only once the script gets to the question, if at all. */
export function yesNoOption<Flags extends string>(flags: Flags, description: string) {
    return new Option(flags, description).choices([
        'yes',
        'no',
    ] as const);
}
