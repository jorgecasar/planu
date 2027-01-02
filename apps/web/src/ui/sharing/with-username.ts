/** «Ana · @ana»; the name alone when there is no username. */
export const withUsername = (name: string, username?: string): string =>
	username ? `${name} · @${username}` : name;
