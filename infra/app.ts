// The whole deployment is one stack: the bucket, the database and (later) the service.
import * as cdk from "aws-cdk-lib";
import { LastralStack } from "./stack.ts";

const app = new cdk.App();
new LastralStack(app, "Lastral", { env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: "us-east-1" } });
