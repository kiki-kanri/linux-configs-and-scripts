/** One item under scripts/cleanup/, exported as `task`. */
export interface CleanupTask {
    /** What is removed and why it is no longer needed. */
    description: string;
    /** Whether anything the task removes is still on the host. */
    isPresent: () => Promise<boolean>;
    /** Throws when removal is not yet safe; `force` skips that check. */
    remove: (options: { force: boolean }) => Promise<void>;
}
