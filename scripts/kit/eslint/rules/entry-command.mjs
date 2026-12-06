export const entryCommand = {
    meta: {
        schema: [],
        type: 'problem',
    },
    create: (context) => {
        let hasCommand = false;
        let hasDescription = false;
        let isParsed = false;
        const messages = [
            [
                () => hasCommand,
                'Parse the arguments with new Command() from @commander-js/extra-typings, even without options, so --help never runs the script.',
            ],
            [
                () => isParsed,
                'Call .parse() or await .parseAsync() on the command; until then --help and wrong arguments still run the script.',
            ],
            [
                () => hasDescription,
                'Describe the script with .description(), which --help shows: what it does and what to watch out for.',
            ],
        ];

        return {
            'CallExpression[callee.property.name="description"]': () => {
                hasDescription = true;
            },
            // Without arguments, which tells the command's parse from JSON.parse and the like.
            'CallExpression[callee.property.name=/^parse(?:Async)?$/][arguments.length=0]': () => {
                isParsed = true;
            },
            'NewExpression[callee.name="Command"]': () => {
                hasCommand = true;
            },
            'Program:exit': (node) => {
                const message = messages.find(([isMet]) => !isMet())?.[1];
                if (message) {
                    context.report({
                        loc: node.loc.start,
                        message,
                    });
                }
            },
        };
    },
};
