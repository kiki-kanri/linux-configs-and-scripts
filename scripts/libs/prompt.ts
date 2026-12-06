import {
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

    if (secret) {
        return await password({
            message,
            validate: (answer: string) => answer ? validate?.(answer) ?? true : 'Required',
        });
    }

    return await input({
        default: defaultValue,
        message,
        validate: (answer: string) => answer ? validate?.(answer) ?? true : 'Required',
    });
}
