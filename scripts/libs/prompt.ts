import { Option } from '@commander-js/extra-typings';
import { resolveValue } from '@kikiutils/scripts-kit/prompt';

const choices = [
    'yes',
    'no',
] as const;

interface ResolveYesNoOptions {
    default: boolean;
    message: string;
    /** From a yesNoOption. */
    value: string | undefined;
}

export async function resolveYesNo({
    default: defaultAnswer,
    message,
    value,
}: ResolveYesNoOptions) {
    return await resolveValue({
        default: defaultAnswer ? 'yes' : 'no',
        choices,
        message,
        value,
    }) === 'yes';
}

/** For .addOption(): a wrong value fails when the arguments are parsed, not only once the script gets to the question, if at all. */
export function yesNoOption<Flags extends string>(flags: Flags, description: string) {
    return new Option(flags, description).choices(choices);
}
