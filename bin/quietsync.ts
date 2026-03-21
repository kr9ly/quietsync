#!/usr/bin/env node
import * as cdk from "aws-cdk-lib/core";
import { QuietSyncStack } from "../lib/quietsync-stack";

const app = new cdk.App();
const volumeSizeGbRaw = app.node.tryGetContext("volumeSizeGb");
const storageType = app.node.tryGetContext("storageType") as "ebs" | "s3" | undefined;
new QuietSyncStack(app, "QuietSyncStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
  storageType,
  volumeSizeGb: storageType === "s3" ? undefined : (volumeSizeGbRaw ? Number(volumeSizeGbRaw) : undefined),
  alertEmail: app.node.tryGetContext("alertEmail"),
});
