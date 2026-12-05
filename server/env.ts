// Configuration from the environment. Read lazily, so a script or test that never touches a
// service does not need its variables.
function need(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (see .env)`);
  return value;
}

export const env = {
  get databaseUrl() {
    return need("DATABASE_URL");
  },
  get bucket() {
    return need("BUCKET");
  },
  region: process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "us-east-1",
  port: Number(process.env.PORT ?? 3000),
  production: process.env.NODE_ENV === "production",
};
