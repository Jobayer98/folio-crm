/** Whether this server lets visitors look around in a shared demo workspace; the API reads the same setting. */
export const hasDemo = () => Boolean(process.env.DEMO_VISITOR_EMAIL?.trim());
