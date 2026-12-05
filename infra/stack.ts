import { join } from "node:path";
import * as cdk from "aws-cdk-lib";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import { Platform } from "aws-cdk-lib/aws-ecr-assets";
import * as ecs from "aws-cdk-lib/aws-ecs";
import * as ecsPatterns from "aws-cdk-lib/aws-ecs-patterns";
import * as iam from "aws-cdk-lib/aws-iam";
import * as rds from "aws-cdk-lib/aws-rds";
import * as s3 from "aws-cdk-lib/aws-s3";
import type { Construct } from "constructs";

// Built for a hackathon: public subnets only (no NAT), a publicly reachable database guarded by a
// generated password and SSL, one container, and everything removed by `cdk destroy`.
// The service runs on ECS Fargate rather than App Runner because the server works in the background
// (input jobs, agent turns, tasks), and App Runner throttles the CPU between requests.
export class LastralStack extends cdk.Stack {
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
      credentials: rds.Credentials.fromGeneratedSecret("lastral"),
      databaseName: "lastral",
      allocatedStorage: 20,
      multiAz: false,
      backupRetention: cdk.Duration.days(0),
      deletionProtection: false,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
    });

    new cdk.CfnOutput(this, "BucketName", { value: bucket.bucketName });
    new cdk.CfnOutput(this, "DbSecretArn", { value: db.secret!.secretArn });
    new cdk.CfnOutput(this, "DbHost", { value: db.dbInstanceEndpointAddress });

    // The service is opt-in (`cdk deploy -c service=true`): building its image needs Docker running.
    if (this.node.tryGetContext("service") !== "true") return;

    const service = new ecsPatterns.ApplicationLoadBalancedFargateService(this, "App", {
      cluster: new ecs.Cluster(this, "Cluster", { vpc }),
      cpu: 1024,
      memoryLimitMiB: 3072,
      desiredCount: 1,
      minHealthyPercent: 0,
      publicLoadBalancer: true,
      assignPublicIp: true,
      taskSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      runtimePlatform: { cpuArchitecture: ecs.CpuArchitecture.ARM64, operatingSystemFamily: ecs.OperatingSystemFamily.LINUX },
      taskImageOptions: {
        image: ecs.ContainerImage.fromAsset(join(import.meta.dir, ".."), { platform: Platform.LINUX_ARM64 }),
        containerPort: 3000,
        environment: { NODE_ENV: "production", BUCKET: bucket.bucketName, AWS_REGION: this.region },
        secrets: { DB_SECRET: ecs.Secret.fromSecretsManager(db.secret!) },
      },
    });
    service.targetGroup.configureHealthCheck({ path: "/api/health", healthyHttpCodes: "200" });
    // SSE streams stay open while a turn runs; they carry a heartbeat every 15 s.
    service.loadBalancer.setAttribute("idle_timeout.timeout_seconds", "3600");

    const role = service.taskDefinition.taskRole;
    bucket.grantReadWrite(role);
    role.addToPrincipalPolicy(
      new iam.PolicyStatement({ actions: ["textract:StartDocumentAnalysis", "textract:GetDocumentAnalysis", "textract:AnalyzeDocument"], resources: ["*"] }),
    );
    role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ["bedrock-mantle:CreateInference", "bedrock-mantle:CountTokens", "bedrock:InvokeModel", "bedrock:InvokeModelWithResponseStream"],
        resources: ["*"],
      }),
    );

    // HTTPS without a domain: CloudFront in front of the load balancer, nothing cached.
    const cdn = new cloudfront.Distribution(this, "Cdn", {
      defaultBehavior: {
        origin: new origins.LoadBalancerV2Origin(service.loadBalancer, {
          protocolPolicy: cloudfront.OriginProtocolPolicy.HTTP_ONLY,
          readTimeout: cdk.Duration.seconds(60),
        }),
        allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
        cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
        originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER,
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      },
    });
    new cdk.CfnOutput(this, "Url", { value: `https://${cdn.distributionDomainName}` });
  }
}
