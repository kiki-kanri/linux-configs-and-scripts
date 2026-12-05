export interface CleanupTask {
    description: string;
    isPresent: () => Promise<boolean>;
    /** Throws when removal is not yet safe; `force` skips that check. */
    remove: (options: { force: boolean }) => Promise<void>;
}
