#!/usr/bin/env node
import * as cdk from "aws-cdk-lib/core";
import { QuietSyncStack } from "../lib/quietsync-stack";

const app = new cdk.App();
new QuietSyncStack(app, "QuietSyncStack", {
  env: {
    account: process.env.CDK_DEFAULT_ACCOUNT,
    region: process.env.CDK_DEFAULT_REGION,
  },
  volumeSizeGb: 30,
  alertEmail: app.node.tryGetContext("alertEmail"),
});
