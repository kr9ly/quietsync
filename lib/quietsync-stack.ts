import * as cdk from "aws-cdk-lib/core";
import * as cloudwatch from "aws-cdk-lib/aws-cloudwatch";
import * as cw_actions from "aws-cdk-lib/aws-cloudwatch-actions";
import * as dlm from "aws-cdk-lib/aws-dlm";
import * as ec2 from "aws-cdk-lib/aws-ec2";
import * as events from "aws-cdk-lib/aws-events";
import * as targets from "aws-cdk-lib/aws-events-targets";
import * as iam from "aws-cdk-lib/aws-iam";
import * as lambda from "aws-cdk-lib/aws-lambda";
import * as lambda_destinations from "aws-cdk-lib/aws-lambda-destinations";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as secretsmanager from "aws-cdk-lib/aws-secretsmanager";
import * as sns from "aws-cdk-lib/aws-sns";
import * as ssm from "aws-cdk-lib/aws-ssm";
import { Construct } from "constructs";
import { readFileSync } from "fs";
import { join } from "path";

export interface QuietSyncStackProps extends cdk.StackProps {
  /** Storage backend: "ebs" (default) or "s3" (mountpoint-s3) */
  readonly storageType?: "ebs" | "s3";
  /** EBS volume size in GB (default: 30, ignored when storageType is "s3") */
  readonly volumeSizeGb?: number;
  /** EBS snapshot retention count (default: 7, ignored when storageType is "s3") */
  readonly snapshotRetainCount?: number;
  /** Email address for alert notifications */
  readonly alertEmail?: string;
}

export class QuietSyncStack extends cdk.Stack {
  constructor(
    scope: Construct,
    id: string,
    props?: QuietSyncStackProps
  ) {
    super(scope, id, props);

    const storageType = props?.storageType ?? "ebs";
    const volumeSizeGb = props?.volumeSizeGb ?? 30;
    const snapshotRetainCount = props?.snapshotRetainCount ?? 7;
    const alertEmail = props?.alertEmail;

    // ============================================================
    // Alert Notification
    // ============================================================

    const alertTopic = new sns.Topic(this, "AlertTopic", {
      displayName: "QuietSync Relay Alerts",
    });

    if (alertEmail) {
      new sns.Subscription(this, "AlertEmailSubscription", {
        topic: alertTopic,
        protocol: sns.SubscriptionProtocol.EMAIL,
        endpoint: alertEmail,
      });
    }

    // ============================================================
    // Syncthing Certificate Backup (Device ID 固定化)
    // ============================================================

    const certBucket = new s3.Bucket(this, "CertBucket", {
      bucketName: `quietsync-certs-${this.account}`,
      encryption: s3.BucketEncryption.S3_MANAGED,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      versioned: true,
      removalPolicy: cdk.RemovalPolicy.RETAIN,
      lifecycleRules: [
        {
          noncurrentVersionExpiration: cdk.Duration.days(30),
        },
      ],
    });

    // ============================================================
    // Syncthing Data Storage (S3 mode)
    // ============================================================

    let dataBucket: s3.Bucket | undefined;
    if (storageType === "s3") {
      dataBucket = new s3.Bucket(this, "DataBucket", {
        bucketName: `quietsync-data-${this.account}`,
        encryption: s3.BucketEncryption.S3_MANAGED,
        blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
        versioned: false, // Syncthingが独自にバージョン管理するため不要
        removalPolicy: cdk.RemovalPolicy.RETAIN,
      });
    }

    // ============================================================
    // Tailscale Auth Key Rotation
    // ============================================================

    // OAuth Client credentials (手動でSecrets Managerに事前登録)
    const oauthSecret = secretsmanager.Secret.fromSecretNameV2(
      this,
      "TailscaleOAuthSecret",
      "quietsync/tailscale-oauth"
    );

    // ローテーション用のSSM Parameter (Lambdaが書き込み、EC2が読み取り)
    const authKeyParam = new ssm.StringParameter(this, "TailscaleAuthKey", {
      parameterName: "/quietsync/tailscale-auth-key",
      stringValue: "placeholder", // Lambdaが初回実行時に上書き
      description: "Short-lived Tailscale auth key, rotated daily by Lambda",
      tier: ssm.ParameterTier.STANDARD,
    });

    // Lambda - Tailscale APIで短命auth keyを生成してSSMに保存
    const rotationFn = new lambda.Function(this, "AuthKeyRotationFn", {
      runtime: lambda.Runtime.NODEJS_22_X,
      architecture: lambda.Architecture.ARM_64,
      handler: "index.handler",
      code: lambda.Code.fromAsset(join(__dirname, "..", "lambda", "rotate-auth-key")),
      timeout: cdk.Duration.seconds(30),
      environment: {
        OAUTH_SECRET_NAME: oauthSecret.secretName,
        AUTH_KEY_PARAM_NAME: authKeyParam.parameterName,
      },
      onFailure: new lambda_destinations.SnsDestination(alertTopic),
    });

    oauthSecret.grantRead(rotationFn);
    authKeyParam.grantWrite(rotationFn);

    // EventBridge - 毎日ローテーション
    new events.Rule(this, "RotationSchedule", {
      schedule: events.Schedule.rate(cdk.Duration.days(1)),
      targets: [new targets.LambdaFunction(rotationFn)],
    });

    // ============================================================
    // Network
    // ============================================================

    // VPC - パブリックサブネットのみ（コスト最小化: NATゲートウェイ不要）
    const vpc = new ec2.Vpc(this, "Vpc", {
      maxAzs: 1,
      natGateways: 0,
      subnetConfiguration: [
        {
          name: "Public",
          subnetType: ec2.SubnetType.PUBLIC,
          cidrMask: 24,
        },
      ],
    });

    // Security Group - Tailscale経由のみなのでインバウンドは最小限
    const sg = new ec2.SecurityGroup(this, "SecurityGroup", {
      vpc,
      description: "Syncthing relay - minimal inbound, Tailscale handles connectivity",
      allowAllOutbound: true,
    });

    // ============================================================
    // EC2 Instance
    // ============================================================

    // IAM Role - SSM Parameter Store読み取り + SSM Session Manager + S3証明書バックアップ
    const role = new iam.Role(this, "InstanceRole", {
      assumedBy: new iam.ServicePrincipal("ec2.amazonaws.com"),
      managedPolicies: [
        iam.ManagedPolicy.fromAwsManagedPolicyName("AmazonSSMManagedInstanceCore"),
      ],
    });

    authKeyParam.grantRead(role);
    certBucket.grantReadWrite(role);
    if (dataBucket) {
      dataBucket.grantReadWrite(role);
    }
    // リレー情報（Device ID, Tailscale IP）をSSMに書き込む権限
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["ssm:PutParameter"],
        resources: [
          `arn:aws:ssm:${this.region}:${this.account}:parameter/quietsync/relay-device-id`,
          `arn:aws:ssm:${this.region}:${this.account}:parameter/quietsync/relay-address`,
          `arn:aws:ssm:${this.region}:${this.account}:parameter/quietsync/relay-syncthing-api-key`,
        ],
      })
    );
    role.addToPolicy(
      new iam.PolicyStatement({
        actions: ["cloudwatch:PutMetricData"],
        resources: ["*"],
        conditions: {
          StringEquals: { "cloudwatch:namespace": "QuietSync" },
        },
      })
    );

    // User Data スクリプト (環境変数としてバケット名を注入)
    const userData = ec2.UserData.forLinux();
    userData.addCommands(`export CERT_BUCKET="${certBucket.bucketName}"`);
    userData.addCommands(`export STORAGE_TYPE="${storageType}"`);
    if (dataBucket) {
      userData.addCommands(`export DATA_BUCKET="${dataBucket.bucketName}"`);
    }
    const userDataScript = readFileSync(
      join(__dirname, "..", "scripts", "user-data.sh"),
      "utf-8"
    );
    userData.addCommands(userDataScript);

    // EC2 Instance - t4g.nano (ARM Graviton, 最コスパ)
    const instance = new ec2.Instance(this, "RelayInstance", {
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PUBLIC },
      instanceType: ec2.InstanceType.of(
        ec2.InstanceClass.T4G,
        ec2.InstanceSize.NANO
      ),
      machineImage: ec2.MachineImage.fromSsmParameter(
        "/aws/service/canonical/ubuntu/server/24.04/stable/current/arm64/hvm/ebs-gp3/ami-id"
      ),
      securityGroup: sg,
      role,
      userData,
      blockDevices: [
        {
          deviceName: "/dev/sda1",
          volume: ec2.BlockDeviceVolume.ebs(
            storageType === "s3" ? 8 : volumeSizeGb,
            {
              volumeType: ec2.EbsDeviceVolumeType.GP3,
              encrypted: true,
            }
          ),
        },
      ],
    });

    // ============================================================
    // EBS Snapshot Lifecycle (DLM) - EBS mode only
    // ============================================================

    if (storageType === "ebs") {
      cdk.Tags.of(instance).add("quietsync:backup", "true");

      const dlmRole = new iam.Role(this, "DlmRole", {
        assumedBy: new iam.ServicePrincipal("dlm.amazonaws.com"),
        managedPolicies: [
          iam.ManagedPolicy.fromAwsManagedPolicyName("service-role/AWSDataLifecycleManagerServiceRole"),
        ],
      });

      new dlm.CfnLifecyclePolicy(this, "EbsSnapshotPolicy", {
        description: "Daily EBS snapshots for quietsync-relay",
        state: "ENABLED",
        executionRoleArn: dlmRole.roleArn,
        policyDetails: {
          resourceTypes: ["INSTANCE"],
          targetTags: [
            { key: "quietsync:backup", value: "true" },
          ],
          schedules: [
            {
              name: "DailySnapshot",
              createRule: {
                interval: 24,
                intervalUnit: "HOURS",
                times: ["04:00"], // UTC 04:00 = JST 13:00
              },
              retainRule: {
                count: snapshotRetainCount,
              },
              copyTags: true,
            },
          ],
        },
      });
    }

    // ============================================================
    // CloudWatch Alarm - ヘルスチェック
    // ============================================================

    // RelayHealthy メトリクスが0(unhealthy)になったらアラーム
    const healthAlarm = new cloudwatch.Alarm(this, "RelayHealthAlarm", {
      alarmDescription: "QuietSync relay health check failed",
      metric: new cloudwatch.Metric({
        namespace: "QuietSync",
        metricName: "RelayHealthy",
        dimensionsMap: { InstanceId: instance.instanceId },
        period: cdk.Duration.minutes(15),
        statistic: "Minimum",
      }),
      threshold: 1,
      comparisonOperator:
        cloudwatch.ComparisonOperator.LESS_THAN_THRESHOLD,
      evaluationPeriods: 2, // 30分連続でunhealthyならアラーム
      treatMissingData: cloudwatch.TreatMissingData.BREACHING, // メトリクス未送信もアラーム
    });
    healthAlarm.addAlarmAction(new cw_actions.SnsAction(alertTopic));
    healthAlarm.addOkAction(new cw_actions.SnsAction(alertTopic));

    // ============================================================
    // Outputs
    // ============================================================

    new cdk.CfnOutput(this, "InstanceId", {
      value: instance.instanceId,
    });

    new cdk.CfnOutput(this, "RotationFunctionName", {
      value: rotationFn.functionName,
      description: "Invoke manually to rotate auth key immediately",
    });

    new cdk.CfnOutput(this, "CertBucketName", {
      value: certBucket.bucketName,
      description: "S3 bucket storing Syncthing certificates for Device ID persistence",
    });

    if (dataBucket) {
      new cdk.CfnOutput(this, "DataBucketName", {
        value: dataBucket.bucketName,
        description: "S3 bucket for Syncthing data (mountpoint-s3)",
      });
    }
  }
}
