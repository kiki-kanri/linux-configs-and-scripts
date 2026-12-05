import {
    input,
    password,
} from '@inquirer/prompts';

interface ResolveValueOptions {
    env?: string;
    message: string;
    secret?: boolean;
    validate?: (value: string) => string | undefined;
    value?: string;
}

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
