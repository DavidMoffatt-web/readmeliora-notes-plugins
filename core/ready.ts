// Waiting for a notes app to finish reading what it holds.

/**
 * Resolves when `ready` already says so, when the event `subscribe` listens for fires, or after
 * `timeoutMs`, so a missed event never stops syncing for good.
 */
export function waitFor(
	ready: () => boolean,
	subscribe: (done: () => void) => (() => unknown) | void,
	timeoutMs: number
): Promise<void> {
	if (ready()) return Promise.resolve();
	return new Promise((resolve) => {
		let finished = false;
		let unsubscribe: (() => unknown) | void;
		const done = () => {
			if (finished) return;
			finished = true;
			window.clearTimeout(timer);
			unsubscribe?.();
			resolve();
		};
		const timer = window.setTimeout(done, timeoutMs);
		unsubscribe = subscribe(done);
	});
}
