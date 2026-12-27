// The notes apps are browsers: their timers are on `window`.
Object.assign(globalThis, { window: globalThis });
