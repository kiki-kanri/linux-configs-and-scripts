export interface CheckResult {
    level: 'fail' | 'info' | 'ok' | 'warn';
    message: string;
}

function resultOf(level: CheckResult['level']) {
    return (message: string): CheckResult => ({
        level,
        message,
    });
}

export const fail = resultOf('fail');
export const info = resultOf('info');
export const ok = resultOf('ok');
export const warn = resultOf('warn');
