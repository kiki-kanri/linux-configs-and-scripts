import { libraryDefinitionsOnly } from './rules/library-definitions-only.mjs';
import { restrictedSyntax } from './rules/restricted-syntax/index.mjs';

export const plugin = {
    rules: {
        'library-definitions-only': libraryDefinitionsOnly,
        'restricted-syntax': restrictedSyntax,
    },
};
