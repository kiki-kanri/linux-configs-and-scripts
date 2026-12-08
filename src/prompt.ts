import {
    confirm,
    input,
    password,
} from '@inquirer/prompts';

interface ResolveValueOptions {
    /** Offered in the prompt, and used as is when there is no terminal to ask on. */
    default?: string;
    env?: string;
    message: string;
    secret?: boolean;
    validate?: (value: string) => string | undefined;
    value?: string;
}

/** Call before the first change, so that a run with no terminal and no --yes stops before doing anything. `action` completes "pass --yes to …". */
export function assertCanConfirm(yes: boolean | undefined, action: string) {
    if (!yes && !process.stdin.isTTY) throw new Error(`No terminal to ask on; pass --yes to ${action}.`);
}

export async function confirmUnlessYes(yes: boolean | undefined, message: string, defaultAnswer?: boolean) {
    return yes || await confirm({
        default: defaultAnswer,
        message,
    });
}

export async function resolveValue({
    default: defaultValue,
    env,
    message,
    secret,
    validate,
    value,
}: ResolveValueOptions) {
    const provided = value || (env ? process.env[env] : undefined);
    if (provided) {
        const error = validate?.(provided);
        if (error) throw new Error(`${message}: ${error}`);
        return provided;
    }

    if (!process.stdin.isTTY) {
        if (defaultValue) return defaultValue;
        throw new Error(`${message} is required${env ? `; set ${env}` : ''}.`);
    }

    const validateAnswer = (answer: string) => answer ? validate?.(answer) ?? true : 'Required.';
    if (secret) {
        return await password({
            message,
            validate: validateAnswer,
        });
    }

    return await input({
        default: defaultValue,
        message,
        validate: validateAnswer,
    });
}
