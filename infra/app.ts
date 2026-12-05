// The whole deployment is one stack: the bucket, the database and (later) the service.
import * as cdk from "aws-cdk-lib";
import { GlisStack } from "./stack.ts";

const app = new cdk.App();
new GlisStack(app, "Glis", { env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: "us-east-1" } });
