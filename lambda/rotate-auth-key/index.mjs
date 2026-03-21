import {
  SecretsManagerClient,
  GetSecretValueCommand,
} from "@aws-sdk/client-secrets-manager";
import {
  SSMClient,
  PutParameterCommand,
} from "@aws-sdk/client-ssm";

const secretsManager = new SecretsManagerClient();
const ssm = new SSMClient();

const OAUTH_SECRET_NAME = process.env.OAUTH_SECRET_NAME;
const AUTH_KEY_PARAM_NAME = process.env.AUTH_KEY_PARAM_NAME;

export async function handler() {
  // 1. Secrets ManagerからOAuth client credentialsを取得
  const secretResp = await secretsManager.send(
    new GetSecretValueCommand({ SecretId: OAUTH_SECRET_NAME })
  );
  const { client_id, client_secret } = JSON.parse(secretResp.SecretString);

  // 2. OAuth tokenを取得
  const tokenResp = await fetch("https://api.tailscale.com/api/v2/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id,
      client_secret,
      grant_type: "client_credentials",
    }),
  });

  if (!tokenResp.ok) {
    throw new Error(`OAuth token request failed: ${tokenResp.status} ${await tokenResp.text()}`);
  }

  const { access_token } = await tokenResp.json();

  // 3. 短命auth keyを生成 (有効期限: 2日 = ローテーション間隔 + バッファ)
  const authKeyResp = await fetch("https://api.tailscale.com/api/v2/tailnet/-/keys", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${access_token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      capabilities: {
        devices: {
          create: {
            reusable: true,
            ephemeral: false,
            preauthorized: true,
            tags: ["tag:quietsync-relay"],
          },
        },
      },
      expirySeconds: 172800, // 2 days
    }),
  });

  if (!authKeyResp.ok) {
    throw new Error(`Auth key creation failed: ${authKeyResp.status} ${await authKeyResp.text()}`);
  }

  const { key } = await authKeyResp.json();

  // 4. SSM Parameter Storeに保存
  await ssm.send(
    new PutParameterCommand({
      Name: AUTH_KEY_PARAM_NAME,
      Value: key,
      Type: "String",
      Overwrite: true,
    }),
  );

  console.log("Auth key rotated successfully");
  return { statusCode: 200, body: "Auth key rotated" };
}
