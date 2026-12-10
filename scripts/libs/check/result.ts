export type CheckLevel = 'fail' | 'info' | 'ok' | 'warn';

export interface CheckResult {
    level: CheckLevel;
    message: string;
}

export function fail(message: string): CheckResult {
    return {
        level: 'fail',
        message,
    };
}

export function info(message: string): CheckResult {
    return {
        level: 'info',
        message,
    };
}

export function ok(message: string): CheckResult {
    return {
        level: 'ok',
        message,
    };
}

export function warn(message: string): CheckResult {
    return {
        level: 'warn',
        message,
    };
}
