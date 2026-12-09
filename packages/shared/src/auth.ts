import { z } from 'zod';
import { DisplayNameSchema, EmailSchema, PasswordSchema, RoleSchema, UuidSchema } from './common.js';

export const RegisterRequestSchema = z.object({
  email: EmailSchema,
  password: PasswordSchema,
  displayName: DisplayNameSchema,
  /** Code from an existing Nourvana Club member. */
  inviteCode: z.string().trim().min(4).max(32).optional(),
});
export type RegisterRequest = z.infer<typeof RegisterRequestSchema>;

export const LoginRequestSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(128),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const AdminLoginRequestSchema = LoginRequestSchema.extend({
  /** TOTP code, required for Super_Admin accounts (27.8). */
  mfaCode: z.string().regex(/^\d{6}$/).optional(),
});
export type AdminLoginRequest = z.infer<typeof AdminLoginRequestSchema>;

export const RefreshRequestSchema = z.object({ refreshToken: z.string().min(1) });
export type RefreshRequest = z.infer<typeof RefreshRequestSchema>;

export const LogoutRequestSchema = z.object({ refreshToken: z.string().min(1).optional() });
export type LogoutRequest = z.infer<typeof LogoutRequestSchema>;

export const SocialSignInRequestSchema = z.object({
  idToken: z.string().min(1),
  displayName: DisplayNameSchema.optional(),
});
export type SocialSignInRequest = z.infer<typeof SocialSignInRequestSchema>;

export const AuthTokensSchema = z.object({
  accessToken: z.string(),
  refreshToken: z.string(),
  expiresIn: z.number().int().positive(),
});
export type AuthTokens = z.infer<typeof AuthTokensSchema>;

export const AuthResponseSchema = AuthTokensSchema.extend({
  user: z.object({ id: UuidSchema, email: EmailSchema, role: RoleSchema }),
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;
