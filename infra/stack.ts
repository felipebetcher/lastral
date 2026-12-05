import * as cdk from "aws-cdk-lib";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as rds from "aws-cdk-lib/aws-rds";
import * as s3 from "aws-cdk-lib/aws-s3";
import type { Construct } from "constructs";

// Built for a hackathon: public subnets only (no NAT), a publicly reachable database guarded by a
// generated password and SSL, and everything removed by `cdk destroy`.
export class GlisStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);

    const vpc = new ec2.Vpc(this, "Vpc", {
      natGateways: 0,
      maxAzs: 2,
      subnetConfiguration: [{ name: "public", subnetType: ec2.SubnetType.PUBLIC }],
    });

    const bucket = new s3.Bucket(this, "Files", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const dbSecurity = new ec2.SecurityGroup(this, "DbSecurity", { vpc, description: "Postgres, reachable from anywhere with the password" });
    dbSecurity.addIngressRule(ec2.Peer.anyIpv4(), ec2.Port.tcp(5432));

    const db = new rds.DatabaseInstance(this, "Db", {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_18 }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.SMALL),
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      publiclyAccessible: true,
      securityGroups: [dbSecurity],
      credentials: rds.Credentials.fromGeneratedSecret("glis"),
      databaseName: "glis",
      allocatedStorage: 20,
      multiAz: false,
      backupRetention: cdk.Duration.days(0),
      deletionProtection: false,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    new cdk.CfnOutput(this, "BucketName", { value: bucket.bucketName });
    new cdk.CfnOutput(this, "DbSecretArn", { value: db.secret!.secretArn });
    new cdk.CfnOutput(this, "DbHost", { value: db.dbInstanceEndpointAddress });
  }
}
