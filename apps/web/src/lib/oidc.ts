import "server-only";
import * as client from "openid-client";
import { env } from "./env";

let config: client.Configuration | undefined;

/** Discovery is cached for the process. Plain http issuers (local development only) need explicit opt-in. */
export async function oidcConfig(): Promise<client.Configuration> {
  if (config) return config;
  const e = env();
  const issuer = new URL(e.KEYCLOAK_ISSUER);
  config = await client.discovery(issuer, e.KEYCLOAK_CLIENT_ID, e.KEYCLOAK_CLIENT_SECRET, undefined, {
    // Plain http is accepted only for a local development issuer; production issuers are https and never reach this branch.
    // eslint-disable-next-line @typescript-eslint/no-deprecated -- the library marks it deprecated to discourage use in production
    ...(issuer.protocol === "http:" ? { execute: [client.allowInsecureRequests] } : {}),
  });
  return config;
}

export const callbackUrl = (): string => new URL("/auth/callback", env().PUBLIC_URL).toString();

export async function startLogin(input: { returnTo: string; locale: string }) {
  const cfg = await oidcConfig();
  const verifier = client.randomPKCECodeVerifier();
  const state = client.randomState();
  const nonce = client.randomNonce();
  const url = client.buildAuthorizationUrl(cfg, {
    redirect_uri: callbackUrl(),
    scope: "openid email profile",
    code_challenge: await client.calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
    state,
    nonce,
    ui_locales: input.locale,
  });
  return { url, flow: { verifier, state, nonce, returnTo: input.returnTo } };
}

export async function finishLogin(currentUrl: URL, flow: { verifier: string; state: string; nonce: string }) {
  const cfg = await oidcConfig();
  const tokens = await client.authorizationCodeGrant(cfg, currentUrl, {
    pkceCodeVerifier: flow.verifier,
    expectedState: flow.state,
    expectedNonce: flow.nonce,
  });
  const claims = tokens.claims();
  return { tokens, claims };
}

export async function refresh(refreshToken: string) {
  return client.refreshTokenGrant(await oidcConfig(), refreshToken);
}

export async function endSessionUrl(idToken: string): Promise<URL> {
  return client.buildEndSessionUrl(await oidcConfig(), {
    ...(idToken ? { id_token_hint: idToken } : {}),
    post_logout_redirect_uri: new URL("/", env().PUBLIC_URL).toString(),
  });
}
