// Writes DATABASE_URL and BUCKET into .env from the deployed stack's outputs and the database
// secret. Prints nothing secret.
import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";

const outputs = (await Bun.file("infra/outputs.json").json()).Lastral as { BucketName: string; DbSecretArn: string; DbHost: string };
const client = new SecretsManagerClient({ region: process.env.AWS_REGION ?? process.env.AWS_DEFAULT_REGION ?? "us-east-1" });
const secret = JSON.parse((await client.send(new GetSecretValueCommand({ SecretId: outputs.DbSecretArn }))).SecretString!);
const url = `postgres://${encodeURIComponent(secret.username)}:${encodeURIComponent(secret.password)}@${outputs.DbHost}:${secret.port ?? 5432}/${secret.dbname ?? "lastral"}`;

const lines = (await Bun.file(".env").text()).split("\n").filter((l) => l && !/^(export )?(DATABASE_URL|BUCKET)=/.test(l));
lines.push(`export DATABASE_URL=${url}`, `export BUCKET=${outputs.BucketName}`);
await Bun.write(".env", lines.join("\n") + "\n");
console.log("DATABASE_URL and BUCKET written to .env");
