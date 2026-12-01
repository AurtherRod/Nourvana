import { createRemoteJWKSet, jwtVerify } from 'jose';

export type SocialProvider = 'apple' | 'google';

export interface SocialProfile {
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

/** Verifies a provider ID token. Returns null when the token is invalid. */
export interface SocialVerifier {
  isEnabled(provider: SocialProvider): boolean;
  verify(provider: SocialProvider, idToken: string): Promise<SocialProfile | null>;
}

export interface SocialConfig {
  appleClientId?: string;
  googleClientIds?: string[];
}

const APPLE = { issuer: 'https://appleid.apple.com', jwks: 'https://appleid.apple.com/auth/keys' };
const GOOGLE = {
  issuer: ['https://accounts.google.com', 'accounts.google.com'],
  jwks: 'https://www.googleapis.com/oauth2/v3/certs',
};

/** Real verifier backed by the providers' public JWKS. Providers without a client id are disabled. */
export class JwksSocialVerifier implements SocialVerifier {
  private readonly appleKeys = createRemoteJWKSet(new URL(APPLE.jwks));
  private readonly googleKeys = createRemoteJWKSet(new URL(GOOGLE.jwks));

  constructor(private readonly config: SocialConfig) {}

  isEnabled(provider: SocialProvider): boolean {
    return provider === 'apple'
      ? Boolean(this.config.appleClientId)
      : (this.config.googleClientIds?.length ?? 0) > 0;
  }

  async verify(provider: SocialProvider, idToken: string): Promise<SocialProfile | null> {
    try {
      const { payload } =
        provider === 'apple'
          ? await jwtVerify(idToken, this.appleKeys, {
              issuer: APPLE.issuer,
              audience: this.config.appleClientId,
            })
          : await jwtVerify(idToken, this.googleKeys, {
              issuer: GOOGLE.issuer,
              audience: this.config.googleClientIds,
            });
      if (typeof payload.sub !== 'string' || payload.sub === '') return null;
      const verified = payload.email_verified;
      return {
        subject: payload.sub,
        email: typeof payload.email === 'string' ? payload.email : null,
        emailVerified: verified === true || verified === 'true',
        name: typeof payload.name === 'string' ? payload.name : null,
      };
    } catch {
      return null;
    }
  }
}
