import { antfu } from '@antfu/eslint-config';
import { createBaseConfigs } from '@kikiutils/eslint-config/base';
import { createScriptsConfigs } from '@kikiutils/scripts-kit/eslint';

export default antfu(
    {
        // scripts/kit is a subtree maintained in scripts-kit.
        ignores: [
            'olds/**', // TODO: remove it
            'scripts/kit/**',
        ],
        typescript: true,
    },
    createBaseConfigs('bun', { tsconfigRootDir: import.meta.dirname }),
    createScriptsConfigs(),
    {
        rules: {
            // Keeps the shared config's axios exception. tinyexec does not document Windows PATHEXT, shebang or .cmd handling; execa does.
            'e18e/ban-dependencies': [
                'error',
                {
                    allowed: [
                        'axios',
                        'execa',
                    ],
                },
            ],
        },
    },
);
