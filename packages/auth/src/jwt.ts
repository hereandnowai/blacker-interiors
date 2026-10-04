import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";

export interface VerifiedClaims {
  sub: string;
  email: string | undefined;
  emailVerified: boolean;
  name: string | undefined;
  /** Client the token was issued to (Keycloak `azp`). */
  authorizedParty: string | undefined;
}

export interface VerifierOptions {
  /** Expected `iss`: the public realm URL, e.g. https://designos-auth.<base>/realms/designos. */
  issuer: string;
  /** Expected `aud` (the API's audience mapper value). */
  audience: string;
  /** Key source: createRemoteKeys(jwksUri) in production, createLocalJWKSet in tests. */
  keys: JWTVerifyGetKey;
  /** If set, `azp` must be one of these clients (e.g. only designos-web in production). */
  allowedAuthorizedParties?: readonly string[];
  clockToleranceSeconds?: number;
}

export class TokenError extends Error {
  constructor(
    readonly code: "invalid_token" | "unauthorized_party" | "missing_subject",
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** Cached remote key set. The API reaches Keycloak by its internal URL while `iss` stays the public URL. */
export function createRemoteKeys(jwksUri: string): JWTVerifyGetKey {
  return createRemoteJWKSet(new URL(jwksUri), {
    cooldownDuration: 30_000,
    cacheMaxAge: 600_000,
    timeoutDuration: 5_000,
  });
}

/**
 * Verifies signature, issuer, audience, expiry and algorithm. Only asymmetric algorithms are accepted, so `none` and
 * HMAC downgrade tricks fail. Claims are returned for identity only; permissions always come from the tenant database.
 */
export function createAccessTokenVerifier(
  options: VerifierOptions,
): (token: string) => Promise<VerifiedClaims> {
  const allowed = options.allowedAuthorizedParties ? new Set(options.allowedAuthorizedParties) : undefined;
  return async (token: string): Promise<VerifiedClaims> => {
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, options.keys, {
        issuer: options.issuer,
        audience: options.audience,
        algorithms: ["RS256", "RS384", "RS512", "PS256", "ES256", "ES384", "EdDSA"],
        clockTolerance: options.clockToleranceSeconds ?? 5,
        requiredClaims: ["sub", "exp", "iat"],
      }));
    } catch (err) {
      throw new TokenError("invalid_token", "Token verification failed", { cause: err });
    }
    if (typeof payload.sub !== "string" || payload.sub.length === 0)
      throw new TokenError("missing_subject", "Token has no subject");
    const azp = typeof payload.azp === "string" ? payload.azp : undefined;
    if (allowed && (!azp || !allowed.has(azp)))
      throw new TokenError("unauthorized_party", "Token was issued to a different client");
    const email = typeof payload.email === "string" ? payload.email : undefined;
    const name = typeof payload.name === "string" ? payload.name : undefined;
    return {
      sub: payload.sub,
      email,
      emailVerified: payload.email_verified === true,
      name,
      authorizedParty: azp,
    };
  };
}
