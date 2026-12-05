import {
    input,
    password,
} from '@inquirer/prompts';

export interface ResolveValueOptions {
    /** Environment variable checked after the argument. */
    env?: string;
    message: string;

    /** Masks the prompt; secrets must come from the environment or the prompt, never from argv. */
    secret?: boolean;

    /** Returns an error message for an invalid value. */
    validate?: (value: string) => string | undefined;
    value?: string;
}

/**
 * Takes the value from the argument, then the environment, then an interactive prompt. Without a TTY, a missing value
 * fails instead of waiting for input.
 */
export async function resolveValue({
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

    if (!process.stdin.isTTY) throw new Error(`${message} is required${env ? `; set ${env}` : ''}.`);
    const prompt = secret ? password : input;
    return await prompt({
        message,
        validate: (answer: string) => answer ? validate?.(answer) ?? true : 'Required',
    });
}
