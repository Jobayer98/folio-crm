/** Where this server reaches the API: `API_URL` when it runs elsewhere (its own container), else this machine. */
export const apiOrigin = () => process.env.API_URL ?? `http://127.0.0.1:${process.env.API_PORT ?? "3001"}`;
