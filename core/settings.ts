// Settings both plugins share.
export const DEFAULT_SERVER = 'https://readmeliora.com';

export const SYNC_INTERVALS: [number, string][] = [
	[0, 'Off'],
	[5, 'Every 5 minutes'],
	[15, 'Every 15 minutes'],
	[30, 'Every 30 minutes'],
	[60, 'Every hour'],
	[180, 'Every 3 hours'],
	[300, 'Every 5 hours']
];

export function cleanServer(value: string): string {
	return value.trim().replace(/\/+$/, '') || DEFAULT_SERVER;
}
