/** Static synthetic registrations. They convey no access or enrollment. */
export function controlledConfiguration(port: number) {
  const issuer = `https://as.hcp.test:${port}`;
  return {
    issuer,
    resource: issuer,
    clients: ["a", "b"].map((id) => ({
      id,
      name: `Controlled client ${id.toUpperCase()}`,
      operator: {
        id: "https://example.test/operators/synthetic",
        name: "Synthetic fixture operator",
      },
      redirectUri: `https://client-${id}.hcp.test:${port}/callback`,
    })),
  };
}
