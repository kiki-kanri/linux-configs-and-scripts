import { resolveValue } from '@kikiutils/scripts-kit/prompt';

interface ResolveYesNoOptions {
    default: boolean;
    message: string;
    /** From a <yes|no> option. */
    value: string | undefined;
}

export async function resolveYesNo({
    default: defaultAnswer,
    message,
    value,
}: ResolveYesNoOptions) {
    return await resolveValue({
        default: defaultAnswer ? 'yes' : 'no',
        choices: [
            'yes',
            'no',
        ],
        message,
        value,
    }) === 'yes';
}
