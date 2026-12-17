import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { createClient } from '@supabase/supabase-js';
import { DepartmentCode, Prisma, SoulStatus, UserRole } from '@prisma/client';
import { prisma } from './lib/prisma';
import {
  requireTenantAuth,
  resolveTargetTenantId,
  signAuthToken,
  TenantRequest,
} from './middleware/tenantAuth';
import {
  checkMarzPayCollectionStatus,
  initiateMarzPayCollection,
  isMarzPayConfigured,
  MarzPayStatusResult,
  normalizeMarzPayTarget,
  parseMarzPayWebhookPayload,
  resolveMarzPayCallbackUrl,
  verifyMarzPayWebhookSignature,
} from './services/marzpayService';

dotenv.config();

const app = express();

// Express 4 does not catch errors thrown inside async route handlers: a failed database write
// would leave the request hanging and can crash the whole server. Route every handler's
// rejected promise to the JSON error handler registered at the bottom of this file.
(['get', 'post', 'patch', 'put', 'delete'] as const).forEach((method) => {
  const original = (app[method] as (...args: unknown[]) => unknown).bind(app);
  (app as unknown as Record<string, unknown>)[method] = (...args: unknown[]) => {
    if (args.length < 2) return original(...args);
    const [path, ...handlers] = args;
    return original(
      path,
      ...handlers.map((h) =>
        typeof h === 'function' && h.length < 4
          ? (req: express.Request, res: express.Response, next: express.NextFunction) => {
              try {
                const out = (h as express.RequestHandler)(req, res, next) as unknown;
                if (out && typeof (out as Promise<unknown>).catch === 'function') (out as Promise<unknown>).catch(next);
              } catch (err) {
                next(err);
              }
            }
          : h
      )
    );
  };
});
process.on('unhandledRejection', (reason) => console.error('[unhandledRejection]', reason));
const allowedOrigins = (process.env.FRONTEND_ORIGIN || '')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, '').toLowerCase())
  .filter((o) => o && o !== '*');

app.use(
  cors({
    origin: (requestOrigin, callback) => {
      if (!requestOrigin || allowedOrigins.length === 0) {
        callback(null, true);
        return;
      }
      const normalized = requestOrigin.replace(/\/+$/, '').toLowerCase();
      if (
        allowedOrigins.includes(normalized) ||
        normalized.endsWith('.vercel.app') ||
        // The church's own domain (with or without www, http or https)
        /^https?:\/\/([a-z0-9-]+\.)*openchurch\.tech$/.test(normalized) ||
        normalized.startsWith('http://localhost:')
      ) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin ${requestOrigin} not allowed by CORS`));
    },
    credentials: true,
  })
);
app.use(
  express.json({
    limit: '5mb',
    verify: (req, _res, buf) => {
      (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
    },
  })
);

const cleanEnv = (v?: string): string =>
  (v || '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\s+/g, '');

const SUPABASE_URL = cleanEnv(process.env.SUPABASE_URL) || 'https://myntqhkgeyxkmxypezvu.supabase.co';
const SUPABASE_ANON_KEY = cleanEnv(process.env.SUPABASE_ANON_KEY);
const SUPABASE_SERVICE_ROLE_KEY = cleanEnv(process.env.SUPABASE_SERVICE_ROLE_KEY);
const APP_URL = (cleanEnv(process.env.APP_URL) || cleanEnv(process.env.FRONTEND_ORIGIN) || 'http://localhost:5173').replace(/\/$/, '');
const SUPPORT_WHATSAPP = (process.env.SUPPORT_WHATSAPP || '').trim().replace(/^["']+|["']+$/g, '');

function formatSupabaseKeyError(rawMessage: string, key: string): string {
  if (!/invalid api key|not allowed|jwt/i.test(rawMessage)) {
    return rawMessage;
  }
  if (!key || /^your-|^replace-/i.test(key)) {
    return 'SUPABASE_SERVICE_ROLE_KEY on Render still has a placeholder value. Paste your real service_role / sb_secret_ key from Supabase → Project Settings → API Keys.';
  }
  if (key.startsWith('sb_publishable_')) {
    return 'SUPABASE_SERVICE_ROLE_KEY on Render has your public publishable key (sb_publishable_...). Replace it with your Secret key (sb_secret_... or service_role) from Supabase → Project Settings → API Keys.';
  }
  if (/^(re_|SG\.|xkeysib-)/i.test(key)) {
    return 'SUPABASE_SERVICE_ROLE_KEY on Render has an SMTP key instead of your Supabase key. Paste your Supabase Secret / service_role key from Supabase → Project Settings → API Keys.';
  }
  if (key.startsWith('eyJ')) {
    const decoded = jwt.decode(key) as { role?: string; ref?: string } | null;
    if (decoded?.role === 'anon') {
      return 'SUPABASE_SERVICE_ROLE_KEY on Render has the anon public key instead of the service_role secret key. Copy the service_role secret key from Supabase → Project Settings → API Keys.';
    }
    if (decoded?.ref && !SUPABASE_URL.includes(decoded.ref)) {
      return `SUPABASE_SERVICE_ROLE_KEY belongs to project "${decoded.ref}", which does not match SUPABASE_URL.`;
    }
  } else if (!key.startsWith('sb_secret_')) {
    return 'SUPABASE_SERVICE_ROLE_KEY on Render is not a valid Supabase secret key (must start with sb_secret_... or eyJ...). Re-copy it without quotes from Supabase → Project Settings → API Keys.';
  }
  return `${rawMessage} — Re-copy SUPABASE_SERVICE_ROLE_KEY (Secret / service_role key, without quotes) from Supabase → Project Settings → API Keys into Render → Environment.`;
}

function formatSupabaseInviteError(rawMessage: string, recipientEmail: string, key: string): string {
  if (/invalid api key|not allowed|jwt/i.test(rawMessage)) {
    return formatSupabaseKeyError(rawMessage, key);
  }
  if (/rate limit|over_email_send_rate_limit|too many requests/i.test(rawMessage)) {
    return 'Supabase email rate limit reached (default built-in SMTP only sends 2 emails/hour). Enable Custom SMTP in Supabase → Authentication → SMTP Settings to email all department heads.';
  }
  if (/not authorized|email_address_not_authorized/i.test(rawMessage)) {
    return `Supabase default SMTP only delivers emails to members of your Supabase organization (${recipientEmail} is an external address). Enable Custom SMTP in Supabase → Authentication → SMTP Settings.`;
  }
  return rawMessage;
}

function resolveFrontendOrigin(req: express.Request): string {
  const refererOrigin = (() => {
    const ref = typeof req.headers.referer === 'string' ? req.headers.referer.trim() : '';
    if (!ref) return '';
    try {
      return new URL(ref).origin;
    } catch {
      return '';
    }
  })();

  const candidates = [
    typeof req.headers.origin === 'string' ? req.headers.origin : '',
    refererOrigin,
    cleanEnv(process.env.APP_URL),
    cleanEnv(process.env.FRONTEND_ORIGIN),
    'https://openchurchms.vercel.app',
  ];

  for (const c of candidates) {
    const normalized = c.trim().replace(/\/+$/, '');
    if (
      normalized &&
      !normalized.includes('onrender.com') &&
      !normalized.includes('localhost:')
    ) {
      return normalized;
    }
  }

  for (const c of candidates) {
    const normalized = c.trim().replace(/\/+$/, '');
    if (normalized && !normalized.includes('onrender.com')) {
      return normalized;
    }
  }

  return 'https://openchurchms.vercel.app';
}

async function clearUnconfirmedSupabaseAuthUser(email: string): Promise<boolean> {
  if (!supabaseAdmin) return false;
  try {
    const rows = await prisma.$queryRawUnsafe<
      { id: string; email_confirmed_at: Date | null; last_sign_in_at: Date | null }[]
    >(
      'SELECT id, email_confirmed_at, last_sign_in_at FROM auth.users WHERE lower(email) = $1 LIMIT 1',
      email.trim().toLowerCase()
    );
    const existingAuth = rows?.[0];
    if (existingAuth && !existingAuth.email_confirmed_at && !existingAuth.last_sign_in_at) {
      const { error } = await supabaseAdmin.auth.admin.deleteUser(existingAuth.id);
      return !error;
    }
  } catch (err) {
    console.warn('[Invite] Could not inspect auth.users for re-invite:', err);
  }
  return false;
}

const supabase = SUPABASE_ANON_KEY ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
const supabaseAdmin = SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    })
  : null;

export interface PastorInviteResult {
  sent: boolean;
  status: 'INVITE_SENT' | 'MAGIC_LINK_SENT' | 'MISSING_SERVICE_KEY' | 'FAILED';
  recipientEmail: string;
  welcomeUrl: string;
  message: string;
}

async function sendPastorVerificationInvite(params: {
  pastorName: string;
  pastorEmail: string;
  churchName: string;
  tenantId: string;
  tenantSlug: string;
  trialEndsAt: Date;
  appOrigin?: string;
}): Promise<PastorInviteResult> {
  const recipientEmail = params.pastorEmail.trim().toLowerCase();
  const baseAppUrl = (params.appOrigin?.trim() || APP_URL).replace(/\/+$/, '');
  const redirectTo = `${baseAppUrl}/get-started/${encodeURIComponent(params.tenantSlug)}`;

  if (!supabaseAdmin) {
    return {
      sent: false,
      status: 'MISSING_SERVICE_KEY',
      recipientEmail,
      welcomeUrl: redirectTo,
      message:
        'SUPABASE_SERVICE_ROLE_KEY is not set in backend/.env yet. Add your Supabase service_role key to send verification emails.',
    };
  }

  const trialEndsFormatted = params.trialEndsAt.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  const metadata: Record<string, string> = {
    invite_type: 'PASTOR',
    full_name: params.pastorName.trim(),
    church_name: params.churchName.trim(),
    trial_ends: trialEndsFormatted,
    tenant_id: params.tenantId,
    tenant_slug: params.tenantSlug,
    welcome_url: redirectTo,
    role: 'ADMIN',
  };
  if (SUPPORT_WHATSAPP.trim()) {
    metadata.support_whatsapp = SUPPORT_WHATSAPP.trim();
  }

  let { error: inviteErr } = await supabaseAdmin.auth.admin.inviteUserByEmail(recipientEmail, {
    redirectTo,
    data: metadata,
  });

  if (inviteErr && /already|registered|exists/i.test(inviteErr.message)) {
    const cleared = await clearUnconfirmedSupabaseAuthUser(recipientEmail);
    if (cleared) {
      const retry = await supabaseAdmin.auth.admin.inviteUserByEmail(recipientEmail, {
        redirectTo,
        data: metadata,
      });
      inviteErr = retry.error;
    }
  }

  if (!inviteErr) {
    return {
      sent: true,
      status: 'INVITE_SENT',
      recipientEmail,
      welcomeUrl: redirectTo,
      message: `Verification & welcome link sent to ${recipientEmail}.`,
    };
  }

  // If the pastor already confirmed & signed in before, send an OTP / sign-in verification link instead
  if (/already|registered|exists/i.test(inviteErr.message)) {
    const authClient = supabase || supabaseAdmin;
    const { error: otpErr } = await authClient.auth.signInWithOtp({
      email: recipientEmail,
      options: {
        emailRedirectTo: redirectTo,
        data: metadata,
      },
    });
    if (!otpErr) {
      return {
        sent: true,
        status: 'MAGIC_LINK_SENT',
        recipientEmail,
        welcomeUrl: redirectTo,
        message: `${recipientEmail} is already verified in Supabase Auth — sent a fresh sign-in link.`,
      };
    }
    return {
      sent: false,
      status: 'FAILED',
      recipientEmail,
      welcomeUrl: redirectTo,
      message: formatSupabaseInviteError(otpErr.message, recipientEmail, SUPABASE_SERVICE_ROLE_KEY),
    };
  }

  return {
    sent: false,
    status: 'FAILED',
    recipientEmail,
    welcomeUrl: redirectTo,
    message: formatSupabaseInviteError(inviteErr.message, recipientEmail, SUPABASE_SERVICE_ROLE_KEY),
  };
}

const ROLE_TITLES: Record<UserRole, string> = {
  PLATFORM_ADMIN: 'Network Council',
  ADMIN: 'Church Administrator',
  FINANCE_HOD: 'Head of Finance',
  FINANCE_OFFICER: 'Finance Officer',
  BACENTA_HOD: 'Head of Bacentas',
  BACENTA_LEADER: 'Bacenta Leader',
  AIRPORT_HOD: 'Head of Ushers & Airport Stars',
  AIRPORT_MEMBER: 'Ushers & Airport Stars Check-In',
  TELE_HOD: 'Head of Tele Pastoring',
  TELE_PASTOR: 'Tele Pastor',
  CHILDREN_HOD: "Head of Children's Church",
  CHILDREN_WORKER: "Children's Church Team",
  CAMPUS_HOD: 'Head of Campuses',
  CAMPUS_LEADER: 'Campus Leader',
  DISCIPLESHIP_HOD: 'Head of Discipleship',
  DISCIPLESHIP_MEMBER: 'Discipleship Check-In',
  DEPT_HOD: 'Head of Department',
  DEPT_MEMBER: 'Department Team Member',
};

async function sendDepartmentLeaderInvite(params: {
  fullName: string;
  email: string;
  churchName: string;
  departmentName?: string;
  role: UserRole;
  tenantId: string;
  appOrigin?: string;
}): Promise<{ sent: boolean; recipientEmail: string; signInUrl: string; message: string }> {
  const recipientEmail = params.email.trim().toLowerCase();
  const baseAppUrl = (params.appOrigin?.trim() || APP_URL).replace(/\/+$/, '');
  // Clean path without query params so Supabase Redirect URL allowlist always matches
  const redirectTo = `${baseAppUrl}/login`;
  const signInUrl = `${baseAppUrl}/login?email=${encodeURIComponent(recipientEmail)}`;

  if (!supabaseAdmin) {
    return {
      sent: false,
      recipientEmail,
      signInUrl,
      message: 'SUPABASE_SERVICE_ROLE_KEY not configured on backend server.',
    };
  }

  const metadata: Record<string, string> = {
    invite_type: 'HOD',
    full_name: params.fullName.trim(),
    church_name: params.churchName.trim(),
    role_label: ROLE_TITLES[params.role] || 'Department Head',
    tenant_id: params.tenantId,
    role: params.role,
  };
  if (params.departmentName) {
    metadata.department_name = params.departmentName;
  }
  if (SUPPORT_WHATSAPP.trim()) {
    metadata.support_whatsapp = SUPPORT_WHATSAPP.trim();
  }

  let { error: inviteErr } = await supabaseAdmin.auth.admin.inviteUserByEmail(recipientEmail, {
    redirectTo,
    data: metadata,
  });

  if (inviteErr && /already|registered|exists/i.test(inviteErr.message)) {
    const cleared = await clearUnconfirmedSupabaseAuthUser(recipientEmail);
    if (cleared) {
      const retry = await supabaseAdmin.auth.admin.inviteUserByEmail(recipientEmail, {
        redirectTo,
        data: metadata,
      });
      inviteErr = retry.error;
    }
  }

  if (!inviteErr) {
    console.log(`[Invite] Department head invite dispatched to ${recipientEmail} (${metadata.role_label})`);
    return {
      sent: true,
      recipientEmail,
      signInUrl,
      message: `Invite email sent to ${recipientEmail}`,
    };
  }

  if (/already|registered|exists/i.test(inviteErr.message)) {
    const authClient = supabase || supabaseAdmin;
    const { error: otpErr } = await authClient.auth.signInWithOtp({
      email: recipientEmail,
      options: { emailRedirectTo: redirectTo, data: metadata },
    });
    if (!otpErr) {
      console.log(`[Invite] Department head sign-in link dispatched to ${recipientEmail}`);
      return {
        sent: true,
        recipientEmail,
        signInUrl,
        message: `Sign-in link sent to ${recipientEmail}`,
      };
    }
    const formattedOtpErr = formatSupabaseInviteError(
      otpErr.message,
      recipientEmail,
      SUPABASE_SERVICE_ROLE_KEY
    );
    console.warn(`[Invite] OTP failed for ${recipientEmail}: ${otpErr.message}`);
    return { sent: false, recipientEmail, signInUrl, message: formattedOtpErr };
  }

  const formattedErr = formatSupabaseInviteError(
    inviteErr.message,
    recipientEmail,
    SUPABASE_SERVICE_ROLE_KEY
  );
  console.warn(`[Invite] Invite failed for ${recipientEmail}: ${inviteErr.message}`);
  return { sent: false, recipientEmail, signInUrl, message: formattedErr };
}

const CORE_DEPARTMENTS: { code: DepartmentCode; name: string; description: string }[] = [
  {
    code: 'ADMIN',
    name: 'Administration',
    description: 'Overall church oversight, attendance %, budgets, finance & serving members',
  },
  {
    code: 'FINANCE',
    name: 'Finance Department',
    description: 'Per-service Offertory, Tithe, Partner-linked Partnership & payouts',
  },
  {
    code: 'BACENTA',
    name: 'Bacenta Ministry',
    description: 'Micro-church home fellowships, outreach reports, attendance & meeting offerings',
  },
  {
    code: 'AIRPORT_STARS',
    name: 'Ushers & Airport Stars',
    description: 'Service creation, rapid member check-in & first-timer registration',
  },
  {
    code: 'TELE_PASTORING',
    name: 'Tele Pastoring',
    description: '3-missed-services retention, physical/phone reachouts & 4-week soul care',
  },
  {
    code: 'CHILDRENS_CHURCH',
    name: "Children's Church",
    description: 'Service check-in, child salvations & 3-missed-services guardian follow-up',
  },
  {
    code: 'CAMPUSES',
    name: 'Campuses Ministry',
    description: 'University & school campus fellowships, outreach reports & offerings',
  },
  {
    code: 'DISCIPLESHIP',
    name: 'Discipleship',
    description: 'Discipleship classes, member check-in and progress from enrolled to completed',
  },
];

/** Churches created before a department existed get it the next time they load (e.g. Discipleship). */
async function ensureCoreDepartments(tenantId: string): Promise<void> {
  await prisma.department.createMany({
    data: CORE_DEPARTMENTS.map((d) => ({ tenantId, code: d.code, name: d.name, description: d.description })),
    skipDuplicates: true,
  });
}

// ─── 1. HEALTH CHECK (PRISMA <-> SUPABASE POSTGRESQL) ─────────────────────────

app.get('/api/health', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({
      status: 'ok',
      orm: 'Prisma',
      database: 'Supabase PostgreSQL Connected',
    });
  } catch (err: unknown) {
    res.status(503).json({
      status: 'degraded',
      orm: 'Prisma',
      error: err instanceof Error ? err.message : 'Database connection failed',
    });
  }
});

// ─── 2. AUTHENTICATION (BACKEND-ONLY JWT + PRISMA + SUPABASE GOOGLE OAUTH) ───

// Verify Supabase-issued JWT via /auth/v1/user (if API key present) or Supabase public JWKS (ES256)
async function verifySupabaseAccessToken(accessToken: string): Promise<{
  email: string;
  avatarUrl: string;
  fullName: string;
} | null> {
  const apiKey = SUPABASE_ANON_KEY || SUPABASE_SERVICE_ROLE_KEY;
  if (apiKey) {
    try {
      const sbRes = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          apikey: apiKey,
        },
      });
      if (sbRes.ok) {
        const sbUser = (await sbRes.json()) as {
          email?: string;
          user_metadata?: { full_name?: string; avatar_url?: string };
        };
        if (sbUser.email) {
          return {
            email: sbUser.email,
            avatarUrl: sbUser.user_metadata?.avatar_url || '',
            fullName: sbUser.user_metadata?.full_name || '',
          };
        }
      }
    } catch {
      // Fall through to cryptographic JWKS verification
    }
  }

  // Cryptographic verification against Supabase Auth's public JWKS endpoint (works without SUPABASE_ANON_KEY)
  const decodedHeader = jwt.decode(accessToken, { complete: true }) as {
    header?: { kid?: string; alg?: string };
  } | null;
  if (!decodedHeader?.header) return null;

  const jwksRes = await fetch(`${SUPABASE_URL}/auth/v1/.well-known/jwks.json`);
  if (!jwksRes.ok) return null;

  const jwks = (await jwksRes.json()) as { keys?: (crypto.JsonWebKey & { kid?: string })[] };
  const matchingJwk =
    jwks.keys?.find((k) => !decodedHeader.header?.kid || k.kid === decodedHeader.header.kid) ||
    jwks.keys?.[0];
  if (!matchingJwk) return null;

  const publicKey = crypto.createPublicKey({ key: matchingJwk, format: 'jwk' });
  const verifiedPayload = jwt.verify(accessToken, publicKey, {
    algorithms: ['ES256', 'RS256'],
    issuer: `${SUPABASE_URL}/auth/v1`,
  }) as {
    email?: string;
    user_metadata?: { full_name?: string; avatar_url?: string; picture?: string; name?: string };
  };

  if (!verifiedPayload?.email) return null;
  return {
    email: verifiedPayload.email,
    avatarUrl:
      verifiedPayload.user_metadata?.avatar_url ||
      verifiedPayload.user_metadata?.picture ||
      '',
    fullName:
      verifiedPayload.user_metadata?.full_name ||
      verifiedPayload.user_metadata?.name ||
      '',
  };
}

// Public church welcome metadata for the custom Pastor login page (/get-started/:slug)
app.get('/api/public/welcome/:slug', async (req, res) => {
  try {
    const slugParam = String(req.params.slug || '').trim().toLowerCase();
    if (!slugParam) {
      res.status(400).json({ error: 'Missing church identifier' });
      return;
    }

    const tenant = await prisma.tenant.findFirst({
      where: {
        OR: [{ slug: slugParam }, ...(slugParam.length === 36 ? [{ id: slugParam }] : [])],
      },
    });

    if (!tenant) {
      res.status(404).json({ error: 'Church not found' });
      return;
    }

    const pastorUser = await prisma.user.findFirst({
      where: { tenantId: tenant.id, role: 'ADMIN', isActive: true },
      orderBy: { createdAt: 'desc' },
      select: { fullName: true, email: true },
    });

    res.json({
      church: {
        id: tenant.id,
        name: tenant.name,
        shortName: tenant.shortName,
        slug: tenant.slug,
        logoUrl: tenant.logoUrl,
        city: tenant.city,
        country: tenant.country,
      },
      pastorName: pastorUser?.fullName || '',
      pastorEmail: pastorUser?.email || '',
    });
  } catch (err: unknown) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed loading church welcome details',
    });
  }
});

// Resolve church & pastor details when a pastor taps the Supabase email invite link (shows custom church login page)
app.post('/api/auth/supabase/invite-context', async (req, res) => {
  try {
    const { accessToken, tokenHash, type } = req.body as {
      accessToken?: string;
      tokenHash?: string;
      type?: 'invite' | 'magiclink' | 'signup' | 'email';
    };

    let sbEmail = '';
    if (tokenHash) {
      const authClient = supabase || supabaseAdmin;
      if (!authClient) {
        res.status(500).json({ error: 'Supabase API keys are not configured on backend.' });
        return;
      }
      const { data, error } = await authClient.auth.verifyOtp({
        token_hash: tokenHash,
        type: type || 'invite',
      });
      if (error || !data?.user?.email) {
        res.status(401).json({ error: error?.message || 'Invite link is invalid or expired.' });
        return;
      }
      sbEmail = data.user.email;
    } else if (accessToken) {
      const verified = await verifySupabaseAccessToken(accessToken);
      if (!verified?.email) {
        res.status(401).json({ error: 'Invalid or expired invite link.' });
        return;
      }
      sbEmail = verified.email;
    } else {
      res.status(400).json({ error: 'Missing invite token' });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { email: sbEmail.toLowerCase() },
      include: { tenant: true },
    });

    if (!user || !user.tenant) {
      res.status(404).json({ error: 'No church is linked to this invite email.' });
      return;
    }

    res.json({
      church: {
        id: user.tenant.id,
        name: user.tenant.name,
        shortName: user.tenant.shortName,
        slug: user.tenant.slug,
        logoUrl: user.tenant.logoUrl,
        city: user.tenant.city,
        country: user.tenant.country,
      },
      pastorName: user.fullName,
      pastorEmail: user.email,
      userRole: user.role,
    });
  } catch (err: unknown) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed resolving church invite link',
    });
  }
});

// Retrieve Supabase-hosted Google OAuth initiation URL
// Opened as a normal page (not fetch): the phone shows a loading page while the server wakes up,
// instead of a request that iPhone home-screen apps drop ("Load failed").
app.get('/api/auth/supabase/google', (req, res) => {
  const queryOrigin = typeof req.query.origin === 'string' ? req.query.origin.trim() : '';
  const nextPath = typeof req.query.next === 'string' && req.query.next.startsWith('/') ? req.query.next : '/login';
  const loginHint = typeof req.query.loginHint === 'string' ? req.query.loginHint.trim() : '';
  const origin = (queryOrigin || process.env.APP_URL || process.env.FRONTEND_ORIGIN || 'http://localhost:5173').replace(/\/+$/, '');
  if (!/^https?:\/\/[^/\s]+$/.test(origin)) {
    res.status(400).send('Invalid origin');
    return;
  }
  const redirectUrl = `${origin}${nextPath}`;
  const hintParam = loginHint ? `&login_hint=${encodeURIComponent(loginHint)}` : '';
  res.redirect(302, `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectUrl)}&prompt=select_account${hintParam}`);
});

app.get('/api/auth/supabase/google-url', (req, res) => {
  const queryOrigin = typeof req.query.origin === 'string' ? req.query.origin.trim() : '';
  const nextPath =
    typeof req.query.next === 'string' && req.query.next.startsWith('/')
      ? req.query.next
      : '/login';
  const loginHint = typeof req.query.loginHint === 'string' ? req.query.loginHint.trim() : '';
  const origin = (
    queryOrigin ||
    req.headers.origin ||
    process.env.APP_URL ||
    process.env.FRONTEND_ORIGIN ||
    'http://localhost:5173'
  ).replace(/\/+$/, '');
  const redirectUrl = `${origin}${nextPath}`;
  const hintParam = loginHint ? `&login_hint=${encodeURIComponent(loginHint)}` : '';
  const url = `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectUrl)}&prompt=select_account${hintParam}`;
  res.json({ url });
});

// Exchange Supabase Auth access token or email invite token_hash for church session
app.post('/api/auth/supabase/callback', async (req, res) => {
  try {
    const { accessToken, tokenHash, type } = req.body as {
      accessToken?: string;
      tokenHash?: string;
      type?: 'invite' | 'magiclink' | 'signup' | 'email';
    };

    let sbEmail = '';
    let sbAvatarUrl = '';

    if (tokenHash) {
      const authClient = supabase || supabaseAdmin;
      if (!authClient) {
        res.status(500).json({
          error: 'Supabase API keys are not configured in backend/.env yet.',
        });
        return;
      }
      const { data, error } = await authClient.auth.verifyOtp({
        token_hash: tokenHash,
        type: type || 'invite',
      });
      if (error || !data?.user?.email) {
        res.status(401).json({
          error: error?.message || 'Verification link is invalid or has expired.',
        });
        return;
      }
      sbEmail = data.user.email;
      sbAvatarUrl = data.user.user_metadata?.avatar_url || '';
    } else if (accessToken) {
      const verified = await verifySupabaseAccessToken(accessToken);
      if (!verified) {
        res.status(401).json({ error: 'Invalid or expired Supabase authentication token' });
        return;
      }
      sbEmail = verified.email;
      sbAvatarUrl = verified.avatarUrl;
    } else {
      res.status(400).json({ error: 'Supabase access token or verification token_hash is required' });
      return;
    }

    const verifiedEmail = sbEmail.toLowerCase();
    const user = await prisma.user.findUnique({
      where: { email: verifiedEmail },
      include: { tenant: true },
    });

    if (!user || !user.isActive) {
      res.status(404).json({
        error: `Account (${verifiedEmail}) was verified via Supabase, but is not registered in Open Church.`,
        email: verifiedEmail,
      });
      return;
    }

    if (user.tenant && user.tenant.status === 'SUSPENDED') {
      res.status(403).json({ error: 'This church tenant is currently suspended' });
      return;
    }

    const [departments, tenantUsers] = user.tenantId
      ? await Promise.all([
          prisma.department.findMany({ where: { tenantId: user.tenantId } }),
          prisma.user.findMany({
            where: { tenantId: user.tenantId },
            select: {
              id: true,
              tenantId: true,
              fullName: true,
              email: true,
              phoneNumber: true,
              role: true,
              departmentId: true,
              fellowshipUnitId: true,
              isActive: true,
              createdAt: true,
            },
          }),
        ])
      : [[], []];

    const token = signAuthToken({
      sub: user.id,
      tenantId: user.tenantId,
      role: user.role,
      email: user.email,
    });

    const { passwordHash: _pw, tenant, ...safeUser } = user;
    void _pw;

    res.json({
      token,
      user: safeUser,
      tenant: tenant ? { ...tenant, monthlyFee: Number(tenant.monthlyFee) } : null,
      departments,
      users: tenantUsers,
      googlePicture: sbAvatarUrl,
      supabaseLinked: true,
    });
  } catch (err: unknown) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Supabase authentication failed',
    });
  }
});

app.post('/api/auth/google', async (req, res) => {
  try {
    const { credential, email } = req.body as { credential?: string; email?: string };
    let verifiedEmail = email?.trim().toLowerCase();
    let googleProfileName = '';
    let googleProfilePicture = '';

    if (credential) {
      // 1. If Supabase is configured with an anon key, link credential into Supabase Auth
      if (supabase) {
        try {
          const { data: sbData, error: sbErr } = await supabase.auth.signInWithIdToken({
            provider: 'google',
            token: credential,
          });
          if (!sbErr && sbData?.user?.email) {
            verifiedEmail = sbData.user.email.toLowerCase();
            googleProfileName = sbData.user.user_metadata?.full_name || '';
            googleProfilePicture = sbData.user.user_metadata?.avatar_url || '';
          }
        } catch (sbErr) {
          console.warn('Supabase ID token notice:', sbErr);
        }
      }

      // 2. Fallback / direct Google Identity verification
      if (!verifiedEmail) {
        const googleRes = await fetch(
          `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
        );
        if (!googleRes.ok) {
          res.status(401).json({ error: 'Invalid Google authentication token' });
          return;
        }
        const tokenInfo = (await googleRes.json()) as {
          email?: string;
          email_verified?: string | boolean;
          name?: string;
          picture?: string;
          aud?: string;
        };

        if (!tokenInfo.email || (tokenInfo.email_verified !== 'true' && tokenInfo.email_verified !== true)) {
          res.status(401).json({ error: 'Google email address is not verified' });
          return;
        }

        const expectedClientId = process.env.GOOGLE_CLIENT_ID;
        if (expectedClientId && tokenInfo.aud !== expectedClientId) {
          res.status(401).json({ error: 'Google token audience mismatch' });
          return;
        }

        verifiedEmail = tokenInfo.email.toLowerCase();
        googleProfileName = tokenInfo.name || '';
        googleProfilePicture = tokenInfo.picture || '';
      }
    }

    if (!verifiedEmail) {
      res.status(400).json({ error: 'No Google email was provided or resolved' });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { email: verifiedEmail },
      include: { tenant: true },
    });

    if (!user || !user.isActive) {
      res.status(404).json({
        error: `No Open Church account is linked to Google account (${verifiedEmail}). Ask your church administrator to assign your department role.`,
        email: verifiedEmail,
        googleName: googleProfileName,
      });
      return;
    }

    if (user.tenant && user.tenant.status === 'SUSPENDED') {
      res.status(403).json({ error: 'This church tenant is currently suspended' });
      return;
    }

    const [departments, tenantUsers] = user.tenantId
      ? await Promise.all([
          prisma.department.findMany({ where: { tenantId: user.tenantId } }),
          prisma.user.findMany({
            where: { tenantId: user.tenantId },
            select: {
              id: true,
              tenantId: true,
              fullName: true,
              email: true,
              phoneNumber: true,
              role: true,
              departmentId: true,
              fellowshipUnitId: true,
              isActive: true,
              createdAt: true,
            },
          }),
        ])
      : [[], []];

    const token = signAuthToken({
      sub: user.id,
      tenantId: user.tenantId,
      role: user.role,
      email: user.email,
    });

    const { passwordHash: _pw, tenant, ...safeUser } = user;
    void _pw;

    res.json({
      token,
      user: safeUser,
      tenant: tenant ? { ...tenant, monthlyFee: Number(tenant.monthlyFee) } : null,
      departments,
      users: tenantUsers,
      googlePicture: googleProfilePicture,
      supabaseLinked: true,
    });
  } catch (err: unknown) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Google authentication failed',
    });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!email?.trim()) {
      res.status(400).json({ error: 'Email is required' });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      include: { tenant: true },
    });

    if (!user || !user.isActive) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    if (user.tenant && user.tenant.status === 'SUSPENDED') {
      res.status(403).json({ error: 'This church tenant is currently suspended' });
      return;
    }

    // Validate password if supplied; allow dev/prototype quick login if password omitted
    const validPassword = password
      ? await bcrypt.compare(password, user.passwordHash)
      : process.env.NODE_ENV !== 'production';
    if (!validPassword) {
      res.status(401).json({ error: 'Invalid email or password' });
      return;
    }

    const token = signAuthToken({
      sub: user.id,
      tenantId: user.tenantId,
      role: user.role,
      email: user.email,
    });

    const { passwordHash: _pw, tenant, ...safeUser } = user;
    void _pw;

    res.json({
      token,
      user: safeUser,
      tenant,
    });
  } catch (err: unknown) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Authentication failed',
    });
  }
});

// ─── 3. MULTI-TENANT BOOTSTRAP SNAPSHOT ───────────────────────────────────────

app.get('/api/bootstrap', requireTenantAuth, async (req: TenantRequest, res) => {
  try {
    const isPlatform = req.userRole === 'PLATFORM_ADMIN';
    if (!isPlatform && req.tenantId) await ensureCoreDepartments(req.tenantId).catch(() => undefined);
    const tenantFilter = isPlatform
      ? req.query.tenantId
        ? { tenantId: String(req.query.tenantId) }
        : {}
      : { tenantId: req.tenantId! };

    const [
      tenants,
      departments,
      users,
      members,
      children,
      servingMembers,
      services,
      serviceAttendance,
      childAttendance,
      partners,
      deptContributions,
      workplansRaw,
      requisitionsRaw,
      financeTransactions,
      fellowshipUnits,
      fellowshipMeetings,
      fellowshipMeetingAttendance,
      fellowshipOutreaches,
      teleReachouts,
      absenteeFollowups,
      soulsWon,
      soulFollowupWeeks,
      subscriptionPaymentsRaw,
      accountabilitiesRaw,
      discipleshipClasses,
      discipleshipEnrollments,
      discipleshipAttendance,
      discipleshipSettings,
      discipleshipCourses,
      discipleshipLessons,
      firstTimerFollowups,
      benmpPayments,
      benmpPledges,
    ] = await Promise.all([
      isPlatform
        ? prisma.tenant.findMany({ orderBy: { name: 'asc' } })
        : prisma.tenant.findMany({ where: { id: req.tenantId! } }),
      prisma.department.findMany({ where: tenantFilter }),
      prisma.user.findMany({
        where: isPlatform ? {} : { tenantId: req.tenantId! },
        select: {
          id: true,
          tenantId: true,
          fullName: true,
          email: true,
          phoneNumber: true,
          role: true,
          departmentId: true,
          fellowshipUnitId: true,
          isActive: true,
          createdAt: true,
        },
      }),
      prisma.member.findMany({ where: tenantFilter }),
      prisma.child.findMany({ where: tenantFilter }),
      prisma.servingMember.findMany({ where: tenantFilter }),
      prisma.service.findMany({ where: tenantFilter, orderBy: { serviceDate: 'desc' } }),
      prisma.serviceAttendance.findMany({ where: tenantFilter }),
      prisma.childAttendance.findMany({ where: tenantFilter }),
      prisma.partner.findMany({ where: tenantFilter }),
      prisma.deptContribution.findMany({ where: tenantFilter }),
      prisma.workplan.findMany({ where: tenantFilter, include: { items: true } }),
      prisma.requisition.findMany({ where: tenantFilter }),
      prisma.financeTransaction.findMany({ where: tenantFilter }),
      prisma.fellowshipUnit.findMany({ where: tenantFilter }),
      prisma.fellowshipMeeting.findMany({ where: tenantFilter }),
      prisma.fellowshipMeetingAttendance.findMany({ where: tenantFilter }),
      prisma.fellowshipOutreach.findMany({ where: tenantFilter }),
      prisma.teleReachout.findMany({ where: tenantFilter }),
      prisma.absenteeFollowup.findMany({ where: tenantFilter }),
      prisma.soulWon.findMany({ where: tenantFilter }),
      prisma.soulFollowupWeek.findMany({ where: tenantFilter }),
      prisma.subscriptionPayment.findMany({
        where: tenantFilter,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.requisitionAccountability.findMany({ where: tenantFilter }),
      prisma.discipleshipClass.findMany({ where: tenantFilter, orderBy: { classDate: 'desc' } }),
      prisma.discipleshipEnrollment.findMany({ where: tenantFilter }),
      prisma.discipleshipAttendance.findMany({ where: tenantFilter }),
      prisma.discipleshipSettings.findMany({ where: tenantFilter }),
      prisma.discipleshipCourse.findMany({ where: tenantFilter, orderBy: { createdAt: 'asc' } }),
      prisma.discipleshipLesson.findMany({ where: tenantFilter, orderBy: [{ courseId: 'asc' }, { position: 'asc' }] }),
      prisma.firstTimerFollowup.findMany({ where: tenantFilter }),
      prisma.benmpPayment.findMany({ where: tenantFilter, orderBy: { paidOn: 'desc' } }),
      prisma.benmpPledge.findMany({ where: tenantFilter }),
    ]);

    const requisitions = requisitionsRaw.map((r) => ({
      ...r,
      items: Array.isArray(r.itemsJson) ? r.itemsJson : [],
    }));

    const subscriptionPayments = subscriptionPaymentsRaw.map((p) => ({
      ...p,
      amount: Number(p.amount),
    }));

    res.json({
      tenants: tenants.map((t) => ({ ...t, monthlyFee: Number(t.monthlyFee) })),
      departments,
      users,
      members,
      children,
      servingMembers,
      services,
      serviceAttendance,
      childAttendance,
      partners,
      deptContributions,
      workplans: workplansRaw,
      requisitions,
      financeTransactions,
      fellowshipUnits,
      fellowshipMeetings,
      fellowshipMeetingAttendance,
      fellowshipOutreaches,
      teleReachouts,
      absenteeFollowups,
      soulsWon,
      soulFollowupWeeks,
      subscriptionPayments,
      requisitionAccountabilities: accountabilitiesRaw.map((a) => ({
        ...a,
        items: Array.isArray(a.itemsJson) ? a.itemsJson : [],
        receiptPaths: Array.isArray(a.receiptPaths) ? a.receiptPaths : [],
      })),
      discipleshipClasses,
      discipleshipEnrollments,
      discipleshipAttendance,
      discipleshipSettings,
      discipleshipCourses,
      discipleshipLessons,
      firstTimerFollowups,
      benmpPayments,
      benmpPledges,
    });
  } catch (err: unknown) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed loading tenant bootstrap data',
    });
  }
});

// ─── 4. PLATFORM COUNCIL: TENANT PROVISIONING ─────────────────────────────────

const HOD_ROLE_BY_DEPT: Partial<Record<DepartmentCode, UserRole>> = {
  ADMIN: 'ADMIN',
  FINANCE: 'FINANCE_HOD',
  BACENTA: 'BACENTA_HOD',
  AIRPORT_STARS: 'AIRPORT_HOD',
  TELE_PASTORING: 'TELE_HOD',
  CHILDRENS_CHURCH: 'CHILDREN_HOD',
  CAMPUSES: 'CAMPUS_HOD',
  DISCIPLESHIP: 'DISCIPLESHIP_HOD',
  CUSTOM: 'DEPT_HOD',
};

app.post('/api/platform/tenants', requireTenantAuth, async (req: TenantRequest, res) => {
  if (req.userRole !== 'PLATFORM_ADMIN') {
    res.status(403).json({ error: 'Platform Council access required' });
    return;
  }

  try {
    const {
      name,
      slug,
      logoUrl,
      currency,
      city,
      country,
      adminName,
      adminEmail,
      adminPhone,
      adminPassword,
      leadPastor,
      departmentHeads,
      shortName,
      address,
      phone,
      email,
      timezone,
      launchDate,
    } = req.body as {
      shortName?: string;
      address?: string;
      phone?: string;
      email?: string;
      timezone?: string;
      launchDate?: string;
      name: string;
      slug?: string;
      logoUrl?: string;
      currency?: string;
      city?: string;
      country?: string;
      adminName: string;
      adminEmail: string;
      adminPhone?: string;
      adminPassword?: string;
      leadPastor?: { name: string; email: string; phone?: string } | null;
      departmentHeads?: { code: DepartmentCode; name: string; email: string; phone?: string }[];
    };

    const passwordHash = await bcrypt.hash(adminPassword || 'openchurch123', 10);
    const normalizedSlug = String(slug || name)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    const trialEndsAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const result = await prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          name: String(name).trim(),
          slug: normalizedSlug || `church-${Date.now().toString(36)}`,
          logoUrl: logoUrl || '/logo.jpg',
          currency: currency || 'UGX',
          city: city || '',
          country: country || '',
          status: 'ACTIVE',
          subscriptionStatus: 'TRIALING',
          monthlyFee: 50000,
          trialEndsAt,
          shortName: shortName?.trim() || null,
          address: address?.trim() || null,
          phone: phone?.trim() || null,
          email: email?.trim().toLowerCase() || null,
          timezone: timezone || null,
          launchDate: launchDate || null,
        },
      });

      await tx.department.createMany({
        data: CORE_DEPARTMENTS.map((d) => ({
          tenantId: tenant.id,
          code: d.code,
          name: d.name,
          description: d.description,
        })),
      });

      const departments = await tx.department.findMany({
        where: { tenantId: tenant.id },
      });

      const adminDept = departments.find((d) => d.code === 'ADMIN')!;
      const normalizedAdminEmail = String(adminEmail).trim().toLowerCase();

      const adminUser = await tx.user.create({
        data: {
          tenantId: tenant.id,
          fullName: String(adminName).trim(),
          email: normalizedAdminEmail,
          passwordHash,
          phoneNumber: adminPhone || '',
          role: 'ADMIN',
          departmentId: adminDept.id,
        },
      });

      const seenEmails = new Set<string>([normalizedAdminEmail]);
      const createdUsers = [adminUser];

      // Create separate Lead Pastor account if distinct from Church Administrator
      if (leadPastor?.name?.trim() && leadPastor?.email?.trim()) {
        const pEmail = leadPastor.email.trim().toLowerCase();
        if (!seenEmails.has(pEmail)) {
          seenEmails.add(pEmail);
          const pastorUser = await tx.user.create({
            data: {
              tenantId: tenant.id,
              fullName: leadPastor.name.trim(),
              email: pEmail,
              passwordHash,
              phoneNumber: leadPastor.phone || '',
              role: 'ADMIN',
              departmentId: adminDept.id,
            },
          });
          createdUsers.push(pastorUser);
        }
      }

      // Create optional Department Heads (HODs)
      if (Array.isArray(departmentHeads)) {
        for (const h of departmentHeads) {
          const hEmail = h.email?.trim().toLowerCase();
          const hDept = departments.find((d) => d.code === h.code);
          const hRole = HOD_ROLE_BY_DEPT[h.code];
          if (h.name?.trim() && hEmail && !seenEmails.has(hEmail) && hDept && hRole) {
            seenEmails.add(hEmail);
            const hodUser = await tx.user.create({
              data: {
                tenantId: tenant.id,
                fullName: h.name.trim(),
                email: hEmail,
                passwordHash,
                phoneNumber: h.phone || '',
                role: hRole,
                departmentId: hDept.id,
              },
            });
            createdUsers.push(hodUser);
          }
        }
      }

      return { tenant, departments, adminUser, users: createdUsers };
    });

    // Send Supabase verification / welcome link (invite-welcome.html) to the Lead Pastor
    const pastorTarget =
      leadPastor?.email?.trim() && leadPastor?.name?.trim()
        ? { name: leadPastor.name.trim(), email: leadPastor.email.trim() }
        : { name: String(adminName).trim(), email: String(adminEmail).trim() };

    const reqOrigin = resolveFrontendOrigin(req);

    const verification = await sendPastorVerificationInvite({
      pastorName: pastorTarget.name,
      pastorEmail: pastorTarget.email,
      churchName: result.tenant.name,
      tenantId: result.tenant.id,
      tenantSlug: result.tenant.slug,
      trialEndsAt: result.tenant.trialEndsAt,
      appOrigin: reqOrigin,
    });

    // Also dispatch department invite emails to any separate Administrator or Department Heads added upfront
    const otherLeaders = result.users.filter(
      (u) => u.email.toLowerCase() !== pastorTarget.email.toLowerCase()
    );
    await Promise.allSettled(
      otherLeaders.map((leader) => {
        const dept = result.departments.find((d) => d.id === leader.departmentId);
        return sendDepartmentLeaderInvite({
          fullName: leader.fullName,
          email: leader.email,
          churchName: result.tenant.name,
          departmentName: dept?.name,
          role: leader.role,
          tenantId: result.tenant.id,
          appOrigin: reqOrigin,
        });
      })
    );

    const sanitizeUser = (u: typeof result.adminUser) => {
      const { passwordHash: _pw, ...safe } = u;
      void _pw;
      return safe;
    };

    res.status(201).json({
      tenant: {
        ...result.tenant,
        monthlyFee: Number(result.tenant.monthlyFee),
      },
      departments: result.departments,
      adminUser: sanitizeUser(result.adminUser),
      users: result.users.map(sanitizeUser),
      verification,
    });
  } catch (err: unknown) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed provisioning church tenant',
    });
  }
});

app.post(
  '/api/platform/tenants/:id/resend-invite',
  requireTenantAuth,
  async (req: TenantRequest, res) => {
    if (req.userRole !== 'PLATFORM_ADMIN') {
      res.status(403).json({ error: 'Platform Council access required' });
      return;
    }

    try {
      const tenantId = String(req.params.id);
      const { email } = (req.body || {}) as { email?: string };

      const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
      if (!tenant) {
        res.status(404).json({ error: 'Church tenant not found' });
        return;
      }

      const targetUser = email?.trim()
        ? await prisma.user.findFirst({
            where: { tenantId, email: email.trim().toLowerCase() },
          })
        : await prisma.user.findFirst({
            where: { tenantId, role: 'ADMIN' },
            orderBy: { createdAt: 'asc' },
          });

      if (!targetUser) {
        res.status(404).json({ error: 'No pastor or administrator login found for this church' });
        return;
      }

      const reqOrigin =
        (req.headers.origin as string | undefined) ||
        (req.headers['x-forwarded-host'] ? `https://${req.headers['x-forwarded-host']}` : undefined);

      const verification = await sendPastorVerificationInvite({
        pastorName: targetUser.fullName,
        pastorEmail: targetUser.email,
        churchName: tenant.name,
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        trialEndsAt: tenant.trialEndsAt,
        appOrigin: reqOrigin,
      });

      res.json({ verification });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed resending verification invite',
      });
    }
  }
);

app.patch(
  '/api/platform/tenants/:id/toggle',
  requireTenantAuth,
  async (req: TenantRequest, res) => {
    if (req.userRole !== 'PLATFORM_ADMIN') {
      res.status(403).json({ error: 'Platform Council access required' });
      return;
    }
    const existing = await prisma.tenant.findUnique({ where: { id: String(req.params.id) } });
    if (!existing) {
      res.status(404).json({ error: 'Tenant not found' });
      return;
    }
    const updated = await prisma.tenant.update({
      where: { id: existing.id },
      data: { status: existing.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' },
    });
    res.json({ data: updated });
  }
);

// Network Council records a bank transfer, MoMo Pay code or cash payment and unlocks the church.
app.post(
  '/api/platform/tenants/:id/payments',
  requireTenantAuth,
  async (req: TenantRequest, res) => {
    if (req.userRole !== 'PLATFORM_ADMIN') {
      res.status(403).json({ error: 'Platform Council access required' });
      return;
    }
    try {
      const tenantId = String(req.params.id);
      const { months, method, referenceNumber, paidOn } = (req.body || {}) as {
        months?: number;
        method?: string;
        referenceNumber?: string;
        paidOn?: string;
      };
      const count = Math.min(12, Math.max(1, Math.floor(Number(months) || 1)));
      const METHODS = ['MTN_MOMO', 'AIRTEL_MONEY', 'BANK_TRANSFER', 'CASH'];
      const paymentMethod = METHODS.includes(String(method)) ? String(method) : 'BANK_TRANSFER';
      const ref = (referenceNumber || '').trim() || `MANUAL-${Date.now().toString(36).toUpperCase()}`;

      const result = await prisma.$transaction(async (tx) => {
        const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
        if (!tenant) throw Object.assign(new Error('Church not found'), { status: 404 });
        const dup = await tx.subscriptionPayment.findFirst({ where: { referenceNumber: ref } });
        if (dup) throw Object.assign(new Error('That reference has already been recorded'), { status: 409 });

        const { periodStart } = computeNextSubscriptionWindow(tenant);
        let periodEnd = periodStart;
        for (let i = 0; i < count; i++) periodEnd = addOneCalendarMonth(periodEnd);
        const paidAt = paidOn && !isNaN(new Date(paidOn).getTime()) ? new Date(paidOn) : new Date();

        const payment = await tx.subscriptionPayment.create({
          data: {
            tenantId,
            amount: Number(tenant.monthlyFee) * count,
            currency: tenant.currency || 'UGX',
            paymentMethod,
            referenceNumber: ref,
            phoneOrAccount: '',
            status: 'COMPLETED',
            periodStart,
            periodEnd,
            recordedBy: req.userId ?? null,
            completedAt: paidAt,
            createdAt: paidAt,
          },
        });
        const updated = await tx.tenant.update({
          where: { id: tenantId },
          data: { subscriptionStatus: 'ACTIVE', status: 'ACTIVE', subscriptionEndsAt: periodEnd, lastPaidAt: paidAt },
        });
        return { payment, tenant: updated };
      });

      res.status(201).json({
        payment: serializeSubscriptionPayment(result.payment),
        tenant: { ...result.tenant, monthlyFee: Number(result.tenant.monthlyFee) },
      });
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status ?? 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Could not record the payment' });
    }
  }
);

// Network Council grants a free trial extension / promotional offer to a church.
app.post(
  '/api/platform/tenants/:id/extend-trial',
  requireTenantAuth,
  async (req: TenantRequest, res) => {
    if (req.userRole !== 'PLATFORM_ADMIN') {
      res.status(403).json({ error: 'Platform Council access required' });
      return;
    }
    try {
      const tenantId = String(req.params.id);
      const { days: rawDays, note } = (req.body || {}) as {
        days?: number;
        note?: string;
      };
      const days = Math.min(365, Math.max(1, Math.floor(Number(rawDays) || 7)));
      const cleanNote = (note || '').trim();
      const offerSummary = cleanNote
        ? `+${days} day${days === 1 ? '' : 's'} · ${cleanNote}`
        : `+${days} day${days === 1 ? '' : 's'} trial extension`;

      const result = await prisma.$transaction(async (tx) => {
        const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
        if (!tenant) throw Object.assign(new Error('Church not found'), { status: 404 });

        const now = new Date();
        const isCurrentlyActivePaid =
          tenant.subscriptionStatus === 'ACTIVE' &&
          tenant.subscriptionEndsAt &&
          tenant.subscriptionEndsAt > now;

        const currentEnd = isCurrentlyActivePaid ? tenant.subscriptionEndsAt : tenant.trialEndsAt;
        const hasFutureWindow =
          currentEnd &&
          currentEnd > now &&
          tenant.subscriptionStatus !== 'PAST_DUE' &&
          tenant.subscriptionStatus !== 'SUSPENDED';

        const periodStart = hasFutureWindow ? currentEnd : now;
        const periodEnd = new Date(periodStart.getTime() + days * 24 * 60 * 60 * 1000);
        const ref = `OFFER-${Date.now().toString(36).toUpperCase()}-${crypto
          .randomBytes(2)
          .toString('hex')
          .toUpperCase()}`;

        const offerRecord = await tx.subscriptionPayment.create({
          data: {
            tenantId,
            amount: 0,
            currency: tenant.currency || 'UGX',
            paymentMethod: 'TRIAL_OFFER',
            referenceNumber: ref,
            phoneOrAccount: offerSummary.slice(0, 190),
            status: 'COMPLETED',
            periodStart,
            periodEnd,
            recordedBy: req.userId ?? null,
            completedAt: now,
            createdAt: now,
          },
        });

        const updated = await tx.tenant.update({
          where: { id: tenantId },
          data: isCurrentlyActivePaid
            ? {
                status: 'ACTIVE',
                subscriptionStatus: 'ACTIVE',
                subscriptionEndsAt: periodEnd,
              }
            : {
                status: 'ACTIVE',
                subscriptionStatus: 'TRIALING',
                trialEndsAt: periodEnd,
              },
        });

        return { offer: offerRecord, tenant: updated };
      });

      res.status(201).json({
        offer: serializeSubscriptionPayment(result.offer),
        tenant: { ...result.tenant, monthlyFee: Number(result.tenant.monthlyFee) },
      });
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status ?? 400;
      res.status(status).json({
        error: err instanceof Error ? err.message : 'Could not extend church trial period',
      });
    }
  }
);

// ─── 4b. GET STARTED: a new church's pastor finishes setting up ──────────────

const requireChurchAdmin = (req: TenantRequest, res: express.Response): string | null => {
  if (req.userRole !== 'ADMIN' || !req.tenantId) {
    res.status(403).json({ error: 'Only the church administrator or lead pastor can do this' });
    return null;
  }
  return req.tenantId;
};

const serializeTenant = <T extends { monthlyFee: unknown }>(t: T) => ({ ...t, monthlyFee: Number(t.monthlyFee) });

app.patch('/api/setup/church', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = requireChurchAdmin(req, res);
  if (!tenantId) return;
  try {
    const b = (req.body || {}) as Record<string, unknown>;
    const str = (k: string) => (typeof b[k] === 'string' ? (b[k] as string).trim() : undefined);
    const name = str('name');
    if (name !== undefined && !name) {
      res.status(400).json({ error: 'Church name is required' });
      return;
    }
    const opt = (k: string) => {
      const v = str(k);
      return v === undefined ? undefined : v || null;
    };
    const updated = await prisma.tenant.update({
      where: { id: tenantId },
      data: {
        ...(name ? { name } : {}),
        ...(str('logoUrl') ? { logoUrl: str('logoUrl') } : {}),
        ...(str('currency') ? { currency: str('currency') } : {}),
        ...(str('city') !== undefined ? { city: str('city') } : {}),
        ...(str('country') !== undefined ? { country: str('country') } : {}),
        shortName: opt('shortName'),
        address: opt('address'),
        phone: opt('phone'),
        email: opt('email')?.toLowerCase() ?? opt('email'),
        timezone: opt('timezone'),
        launchDate: opt('launchDate'),
      },
    });
    res.json({ tenant: serializeTenant(updated) });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not save church info' });
  }
});

// Church Administrator resets all church roles, team logins, custom departments & operational data,
// keeping ONLY the signed-in Administrator, core departments, church profile & subscription.
app.post('/api/admin/reset-church-data', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = requireChurchAdmin(req, res);
  if (!tenantId) return;

  if (!req.userId) {
    res.status(401).json({ error: 'Missing administrator session' });
    return;
  }

  try {
    const { confirmChurchName } = (req.body || {}) as { confirmChurchName?: string };
    const normalizeName = (s?: string | null) =>
      (s || '')
        .trim()
        .toLowerCase()
        .replace(/[\u2013\u2014-]+/g, '-')
        .replace(/\s+/g, ' ');

    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) {
      res.status(404).json({ error: 'Church not found' });
      return;
    }

    const typed = normalizeName(confirmChurchName);
    const fullMatch = normalizeName(tenant.name);
    const shortMatch = normalizeName(tenant.shortName);

    if (!typed || (typed !== fullMatch && (!shortMatch || typed !== shortMatch))) {
      res.status(400).json({
        error: `Please type "${tenant.name}" accurately to confirm resetting your church data.`,
      });
      return;
    }

    const adminUserId = req.userId;
    const otherUsers = await prisma.user.findMany({
      where: { tenantId, id: { not: adminUserId } },
      select: { email: true },
    });

    // Work out the departments to keep before the reset, so the whole reset can run as ONE batched
    // transaction (a single round trip). The old step-by-step interactive transaction took longer than
    // Prisma's 5-second limit over the Supabase pooler and failed with "Transaction not found".
    const existingCore = await prisma.department.findMany({
      where: { tenantId, code: { not: 'CUSTOM' } },
      select: { id: true, code: true },
    });
    const existingCodes = new Set(existingCore.map((d) => d.code));
    const missingCore = CORE_DEPARTMENTS.filter((cd) => !existingCodes.has(cd.code)).map((cd) => ({
      id: crypto.randomUUID(),
      tenantId,
      code: cd.code,
      name: cd.name,
      description: cd.description,
      slug: '',
    }));
    const adminDeptId =
      existingCore.find((d) => d.code === 'ADMIN')?.id ?? missingCore.find((d) => d.code === 'ADMIN')?.id ?? null;
    const t = { where: { tenantId } };

    // Everything is scoped to THIS church (tenantId). Other churches, the church profile,
    // core departments, subscription & payments and the signed-in Administrator are kept.
    const ops: Prisma.PrismaPromise<unknown>[] = [
      // 1. Leaf records first, in foreign-key order
      prisma.discipleshipAttendance.deleteMany(t),
      prisma.discipleshipEnrollment.deleteMany(t),
      prisma.discipleshipClass.deleteMany(t),
      prisma.discipleshipSettings.deleteMany(t),
      prisma.discipleshipLesson.deleteMany(t),
      prisma.discipleshipCourse.deleteMany(t),
      prisma.firstTimerFollowup.deleteMany(t),
      prisma.benmpPayment.deleteMany(t),
      prisma.benmpPledge.deleteMany(t),
      prisma.requisitionAccountability.deleteMany(t),
      prisma.soulFollowupWeek.deleteMany(t),
      prisma.soulWon.deleteMany(t),
      prisma.absenteeFollowup.deleteMany(t),
      prisma.teleReachout.deleteMany(t),
      prisma.fellowshipMeetingAttendance.deleteMany(t),
      prisma.fellowshipMeeting.deleteMany(t),
      prisma.fellowshipOutreach.deleteMany(t),
      prisma.serviceAttendance.deleteMany(t),
      prisma.childAttendance.deleteMany(t),
      // Money before partners/requisitions/services/members (Partner is onDelete: Restrict)
      prisma.financeTransaction.deleteMany(t),
      prisma.deptContribution.deleteMany(t),
      prisma.requisition.deleteMany(t),
      prisma.workplan.deleteMany(t),
      prisma.partner.deleteMany(t),
      prisma.servingMember.deleteMany(t),
      prisma.service.deleteMany(t),
      prisma.child.deleteMany(t),
      prisma.member.deleteMany(t),
      // 2. Make sure every core department exists
      ...missingCore.map((data) => prisma.department.create({ data })),
    ];
    const adminIndex = ops.length;
    ops.push(
      // 3. Keep only the signed-in Administrator, detached from bacentas & custom departments
      prisma.user.update({
        where: { id: adminUserId },
        data: { role: 'ADMIN', departmentId: adminDeptId, fellowshipUnitId: null, isActive: true },
      }),
      prisma.user.deleteMany({ where: { tenantId, id: { not: adminUserId } } }),
      // 4. Bacentas, Campuses and custom departments
      prisma.fellowshipUnit.deleteMany(t),
      prisma.department.deleteMany({ where: { tenantId, code: 'CUSTOM' } }),
    );
    const done = await prisma.$transaction(ops);
    const keptAdmin = done[adminIndex] as Awaited<ReturnType<typeof prisma.user.update>>;
    const coreDepartments = await prisma.department.findMany({ where: { tenantId }, orderBy: { createdAt: 'asc' } });
    const result = { keptAdmin, coreDepartments };

    // Best-effort cleanup of any unconfirmed Supabase Auth invite stubs for removed users
    if (otherUsers.length > 0) {
      void Promise.allSettled(
        otherUsers.map((u) => clearUnconfirmedSupabaseAuthUser(u.email))
      );
    }

    const { passwordHash: _pw, ...safeAdmin } = result.keptAdmin;
    void _pw;

    res.json({
      ok: true,
      tenant: serializeTenant(tenant),
      departments: result.coreDepartments,
      adminUser: safeAdmin,
    });
  } catch (err: unknown) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Could not reset church data',
    });
  }
});

app.post('/api/setup/department-heads', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = requireChurchAdmin(req, res);
  if (!tenantId) return;
  try {
    const { heads } = (req.body || {}) as {
      heads?: { code: DepartmentCode; name: string; email: string; phone?: string }[];
    };
    if (!Array.isArray(heads) || heads.length === 0) {
      res.status(400).json({ error: 'Add at least one department head' });
      return;
    }
    const [tenant, departments] = await Promise.all([
      prisma.tenant.findUnique({ where: { id: tenantId } }),
      prisma.department.findMany({ where: { tenantId } }),
    ]);
    const reqOrigin = resolveFrontendOrigin(req);
    const passwordHash = await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10);
    const created = [];
    const invites = [];
    for (const h of heads) {
      const hEmail = h.email?.trim().toLowerCase();
      const dept = departments.find((d) => d.code === h.code);
      const role = HOD_ROLE_BY_DEPT[h.code];
      if (!h.name?.trim() || !hEmail || !dept || !role) {
        res.status(400).json({ error: 'Each head needs a name, a Google email and a department' });
        return;
      }
      const existing = await prisma.user.findUnique({ where: { email: hEmail } });
      if (existing) {
        res.status(409).json({ error: `${hEmail} already has an Open Church login` });
        return;
      }
      const u = await prisma.user.create({
        data: {
          tenantId,
          fullName: h.name.trim(),
          email: hEmail,
          passwordHash,
          phoneNumber: h.phone?.trim() || '',
          role,
          departmentId: dept.id,
        },
      });
      const { passwordHash: _pw, ...safe } = u;
      void _pw;
      created.push(safe);

      if (tenant) {
        invites.push(
          await sendDepartmentLeaderInvite({
            fullName: u.fullName,
            email: u.email,
            churchName: tenant.name,
            departmentName: dept.name,
            role: u.role,
            tenantId,
            appOrigin: reqOrigin,
          })
        );
      }
    }
    res.status(201).json({ users: created, invites });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not add department heads' });
  }
});

app.post(
  '/api/setup/department-heads/:userId/resend-invite',
  requireTenantAuth,
  async (req: TenantRequest, res) => {
    try {
      const userId = String(req.params.userId || '').trim();
      const targetUser = await prisma.user.findUnique({ where: { id: userId } });
      if (!targetUser || !targetUser.tenantId) {
        res.status(404).json({ error: 'Department head not found' });
        return;
      }

      const canManage =
        req.userRole === 'PLATFORM_ADMIN' ||
        (req.userRole === 'ADMIN' && req.tenantId === targetUser.tenantId);
      if (!canManage) {
        res.status(403).json({ error: 'Only the church administrator or lead pastor can resend invites' });
        return;
      }

      const [tenant, dept] = await Promise.all([
        prisma.tenant.findUnique({ where: { id: targetUser.tenantId } }),
        targetUser.departmentId
          ? prisma.department.findUnique({ where: { id: targetUser.departmentId } })
          : Promise.resolve(null),
      ]);
      if (!tenant) {
        res.status(404).json({ error: 'Church not found' });
        return;
      }

      const invite = await sendDepartmentLeaderInvite({
        fullName: targetUser.fullName,
        email: targetUser.email,
        churchName: tenant.name,
        departmentName: dept?.name,
        role: targetUser.role,
        tenantId: tenant.id,
        appOrigin: resolveFrontendOrigin(req),
      });

      res.json({ invite });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Could not resend department head invite',
      });
    }
  }
);

app.post('/api/setup/start-trial', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = requireChurchAdmin(req, res);
  if (!tenantId) return;
  try {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) {
      res.status(404).json({ error: 'Church not found' });
      return;
    }
    // The 7-day trial starts when the pastor finishes setup (only once), while preserving any longer Council trial offer.
    const defaultTrialEnd = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    const preservedTrialEnd =
      tenant.trialEndsAt && tenant.trialEndsAt > defaultTrialEnd
        ? tenant.trialEndsAt
        : defaultTrialEnd;
    const updated = tenant.setupCompletedAt
      ? tenant
      : await prisma.tenant.update({
          where: { id: tenantId },
          data: {
            setupCompletedAt: new Date(),
            subscriptionStatus: 'TRIALING',
            trialEndsAt: preservedTrialEnd,
          },
        });
    res.json({ tenant: serializeTenant(updated) });
  } catch (err: unknown) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Could not start the free trial' });
  }
});

// Create a department head or serving-member dashboard login & email their invite link
// ─── A church's own departments (Choir, Ushering, Media…) ───────────────────
const DEPT_ICON_KEYS = new Set(['music', 'users', 'megaphone', 'camera', 'heart', 'mic', 'shield', 'hand', 'care', 'food', 'sparkles', 'church']);
const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

// Administration renames a department (core or the church's own).
app.patch('/api/departments/:id', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId || (req.userRole !== 'ADMIN' && req.userRole !== 'PLATFORM_ADMIN')) {
    res.status(403).json({ error: 'Only the church Administrator can rename departments' });
    return;
  }
  try {
    const id = String(req.params.id || '');
    const dept = await prisma.department.findFirst({ where: { id, tenantId } });
    if (!dept) {
      res.status(404).json({ error: 'Department not found' });
      return;
    }
    const clean = String((req.body as { name?: string })?.name ?? '').trim().replace(/\s+/g, ' ');
    if (clean.length < 2 || clean.length > 60) {
      res.status(400).json({ error: 'Give the department a name (2 to 60 letters).' });
      return;
    }
    const others = await prisma.department.findMany({ where: { tenantId, NOT: { id } }, select: { name: true } });
    if (others.some((d) => d.name.trim().toLowerCase() === clean.toLowerCase())) {
      res.status(409).json({ error: `There’s already a department called ${clean}.` });
      return;
    }
    const department = await prisma.department.update({ where: { id }, data: { name: clean } });
    res.json({ department });
  } catch (error) {
    console.error('Rename department failed', error);
    res.status(500).json({ error: 'Could not rename the department' });
  }
});

app.post('/api/departments', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId || (req.userRole !== 'ADMIN' && req.userRole !== 'PLATFORM_ADMIN')) {
    res.status(403).json({ error: 'Only the church Administrator can add departments' });
    return;
  }
  try {
    const { name, description, icon, color } = req.body as { name?: string; description?: string; icon?: string; color?: string };
    const clean = String(name ?? '').trim().replace(/\s+/g, ' ');
    if (clean.length < 2 || clean.length > 60) {
      res.status(400).json({ error: 'Give the department a name (2 to 60 letters).' });
      return;
    }
    const slug = slugify(clean) || `dept-${crypto.randomBytes(3).toString('hex')}`;
    const existing = await prisma.department.findMany({ where: { tenantId }, select: { name: true, slug: true } });
    if (existing.some((d) => d.name.trim().toLowerCase() === clean.toLowerCase() || (d.slug && d.slug === slug))) {
      res.status(409).json({ error: `There’s already a department called ${clean}.` });
      return;
    }
    const department = await prisma.department.create({
      data: {
        tenantId,
        code: 'CUSTOM',
        slug,
        name: clean,
        description: String(description ?? '').trim().slice(0, 200),
        icon: icon && DEPT_ICON_KEYS.has(icon) ? icon : 'users',
        color: typeof color === 'string' && /^#[0-9A-Fa-f]{6}$/.test(color) ? color : null,
      },
    });
    res.status(201).json({ department });
  } catch (error) {
    console.error('Create department failed', error);
    res.status(500).json({ error: 'Could not add the department' });
  }
});

app.post('/api/users', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId) {
    res.status(400).json({ error: 'Missing tenant scope' });
    return;
  }
  try {
    const { id: clientId, fullName, email, phoneNumber, role, departmentId, fellowshipUnitId } = req.body as {
      id?: string;
      fullName: string;
      email: string;
      phoneNumber?: string;
      role: UserRole;
      departmentId?: string | null;
      fellowshipUnitId?: string | null;
    };

    const normalizedEmail = String(email || '').trim().toLowerCase();
    if (!fullName?.trim() || !normalizedEmail) {
      res.status(400).json({ error: 'Full name and Google email are required' });
      return;
    }

    const existing = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (existing) {
      res.status(409).json({ error: `${normalizedEmail} already has an Open Church login` });
      return;
    }

    const passwordHash = await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 10);
    const [tenant, dept, unit] = await Promise.all([
      prisma.tenant.findUnique({ where: { id: tenantId } }),
      departmentId ? prisma.department.findFirst({ where: { id: departmentId, tenantId } }) : Promise.resolve(null),
      // The unit may still be on its way from the phone; the sync links it when it arrives.
      asClientUuid(fellowshipUnitId) ? prisma.fellowshipUnit.findFirst({ where: { id: String(fellowshipUnitId), tenantId } }) : Promise.resolve(null),
    ]);
    const newId = asClientUuid(clientId);
    if (newId && (await prisma.user.findUnique({ where: { id: newId }, select: { id: true } }))) {
      res.status(409).json({ error: 'That login already exists' });
      return;
    }

    const user = await prisma.user.create({
      data: {
        ...(newId ? { id: newId } : {}),
        tenantId,
        fullName: fullName.trim(),
        email: normalizedEmail,
        passwordHash,
        phoneNumber: phoneNumber || '',
        role: role || 'AIRPORT_MEMBER',
        departmentId: dept?.id ?? null,
        fellowshipUnitId: unit?.id ?? null,
      },
    });
    if (unit && (user.role === 'BACENTA_LEADER' || user.role === 'CAMPUS_LEADER')) {
      await prisma.fellowshipUnit.update({ where: { id: unit.id }, data: { leaderUserId: user.id } });
    }

    const reqOrigin = resolveFrontendOrigin(req);

    const invite = tenant
      ? await sendDepartmentLeaderInvite({
          fullName: user.fullName,
          email: user.email,
          churchName: tenant.name,
          departmentName: dept?.name,
          role: user.role,
          tenantId,
          appOrigin: reqOrigin,
        })
      : null;

    const { passwordHash: _pw, ...safeUser } = user;
    void _pw;
    res.status(201).json({ user: safeUser, invite });
  } catch (err: unknown) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Failed creating user login',
    });
  }
});

// Update a team member's dashboard login (name, Google email, phone, role, department, fellowship unit, active state)
app.patch('/api/users/:id', requireTenantAuth, async (req: TenantRequest, res) => {
  try {
    const userId = String(req.params.id || '').trim();
    const targetUser = await prisma.user.findUnique({ where: { id: userId } });
    if (!targetUser || !targetUser.tenantId) {
      res.status(404).json({ error: 'Team member login not found' });
      return;
    }
    if (targetUser.role === 'PLATFORM_ADMIN' && req.userRole !== 'PLATFORM_ADMIN') {
      res.status(403).json({ error: 'Cannot modify a Platform Council account' });
      return;
    }

    const callerRole = String(req.userRole || '');
    const isAdminOrCouncil =
      callerRole === 'PLATFORM_ADMIN' ||
      (callerRole === 'ADMIN' && req.tenantId === targetUser.tenantId);

    let isAllowedHod = false;
    if (!isAdminOrCouncil && callerRole.endsWith('_HOD') && req.tenantId === targetUser.tenantId && req.userId) {
      const caller = await prisma.user.findUnique({
        where: { id: req.userId },
        select: { departmentId: true },
      });
      if (
        caller?.departmentId &&
        targetUser.departmentId === caller.departmentId &&
        targetUser.role !== 'ADMIN'
      ) {
        isAllowedHod = true;
      }
    }

    if (!isAdminOrCouncil && !isAllowedHod) {
      res.status(403).json({ error: 'Only Administration or the Department Head can edit this team member' });
      return;
    }

    const {
      fullName,
      email,
      phoneNumber,
      role,
      departmentId,
      fellowshipUnitId,
      isActive,
    } = (req.body || {}) as {
      fullName?: string;
      email?: string;
      phoneNumber?: string;
      role?: UserRole;
      departmentId?: string | null;
      fellowshipUnitId?: string | null;
      isActive?: boolean;
    };

    const nextEmail =
      email !== undefined ? String(email).trim().toLowerCase() : targetUser.email.toLowerCase();
    const nextName = fullName !== undefined ? String(fullName).trim() : targetUser.fullName;

    if (!nextName || !nextEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(nextEmail)) {
      res.status(400).json({ error: 'Valid full name and Google email are required' });
      return;
    }

    if (nextEmail !== targetUser.email.toLowerCase()) {
      const emailConflict = await prisma.user.findUnique({ where: { email: nextEmail } });
      if (emailConflict && emailConflict.id !== targetUser.id) {
        res.status(409).json({ error: `${nextEmail} already has an Open Church login` });
        return;
      }
    }

    // Prevent self-lockout for the signed-in Administrator
    if (targetUser.id === req.userId) {
      if (role !== undefined && targetUser.role === 'ADMIN' && role !== 'ADMIN') {
        res.status(400).json({ error: 'You cannot remove your own Administrator role' });
        return;
      }
      if (isActive === false) {
        res.status(400).json({ error: 'You cannot deactivate your own account' });
        return;
      }
    }

    let nextRole: UserRole = targetUser.role;
    if (role !== undefined && role !== 'PLATFORM_ADMIN') {
      if (!isAdminOrCouncil && role === 'ADMIN') {
        res.status(403).json({ error: 'Only the Church Administrator can assign Administrator access' });
        return;
      }
      nextRole = role;
    }

    const tenantId = targetUser.tenantId;
    const resolvedDept =
      departmentId === undefined
        ? undefined
        : departmentId
          ? await prisma.department.findFirst({ where: { id: departmentId, tenantId } })
          : null;

    const resolvedUnit =
      fellowshipUnitId === undefined
        ? undefined
        : asClientUuid(fellowshipUnitId)
          ? await prisma.fellowshipUnit.findFirst({ where: { id: String(fellowshipUnitId), tenantId } })
          : null;

    const emailChanged = nextEmail !== targetUser.email.toLowerCase();

    const updatedUser = await prisma.user.update({
      where: { id: targetUser.id },
      data: {
        fullName: nextName,
        email: nextEmail,
        ...(phoneNumber !== undefined ? { phoneNumber: String(phoneNumber).trim() } : {}),
        role: nextRole,
        ...(resolvedDept !== undefined ? { departmentId: resolvedDept ? resolvedDept.id : null } : {}),
        ...(resolvedUnit !== undefined ? { fellowshipUnitId: resolvedUnit ? resolvedUnit.id : null } : {}),
        ...(isActive !== undefined ? { isActive: Boolean(isActive) } : {}),
      },
    });

    // Keep any linked church Member record's name & phone aligned when updated from team login
    const linkedServing = await prisma.servingMember.findMany({
      where: { tenantId, userId: updatedUser.id },
      select: { memberId: true },
    });
    if (linkedServing.length > 0 && (fullName !== undefined || phoneNumber !== undefined)) {
      const memberIds = [...new Set(linkedServing.map((s) => s.memberId))];
      await prisma.member.updateMany({
        where: { tenantId, id: { in: memberIds } },
        data: {
          ...(fullName !== undefined ? { fullName: nextName } : {}),
          ...(phoneNumber !== undefined && String(phoneNumber).trim()
            ? { phoneNumber: String(phoneNumber).trim() }
            : {}),
        },
      });
    }

    let invite = null;
    if (emailChanged && updatedUser.isActive) {
      await clearUnconfirmedSupabaseAuthUser(updatedUser.email);
      const [tenant, dept] = await Promise.all([
        prisma.tenant.findUnique({ where: { id: tenantId } }),
        updatedUser.departmentId
          ? prisma.department.findUnique({ where: { id: updatedUser.departmentId } })
          : Promise.resolve(null),
      ]);
      if (tenant) {
        invite = await sendDepartmentLeaderInvite({
          fullName: updatedUser.fullName,
          email: updatedUser.email,
          churchName: tenant.name,
          departmentName: dept?.name,
          role: updatedUser.role,
          tenantId,
          appOrigin: resolveFrontendOrigin(req),
        });
      }
    }

    const { passwordHash: _pw, ...safeUser } = updatedUser;
    void _pw;
    res.json({ user: safeUser, invite });
  } catch (err: unknown) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Could not update team member details',
    });
  }
});

// ─── 5. MEMBERS, CHILDREN, SERVICES & CHECK-IN (AIRPORT STARS & KIDS) ─────────

const CLIENT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const asClientUuid = (val: unknown): string | undefined =>
  typeof val === 'string' && CLIENT_UUID_RE.test(val.trim()) ? val.trim() : undefined;

/** Birthday is day + month only. Both or neither; anything invalid is dropped. */
const birthdayFields = (body: { birthDay?: unknown; birthMonth?: unknown }) => {
  if (body.birthDay === undefined && body.birthMonth === undefined) return {};
  const d = Number(body.birthDay);
  const m = Number(body.birthMonth);
  const ok = Number.isInteger(d) && Number.isInteger(m) && m >= 1 && m <= 12 && d >= 1 && d <= new Date(2024, m, 0).getDate();
  return ok ? { birthDay: d, birthMonth: m } : { birthDay: null, birthMonth: null };
};

app.post('/api/members', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId) {
    res.status(400).json({ error: 'Missing tenant scope' });
    return;
  }
  const { id, fullName, phoneNumber, gender, residence, bacentaId, campusId, isFirstTimer } =
    req.body;
  const clientId = asClientUuid(id);
  const member = await prisma.member.create({
    data: {
      ...(clientId ? { id: clientId } : {}),
      tenantId,
      fullName,
      phoneNumber,
      gender: gender || 'Female',
      residence: residence || 'General',
      bacentaId: asClientUuid(bacentaId) || null,
      campusId: asClientUuid(campusId) || null,
      isFirstTimer: Boolean(isFirstTimer),
      joinedAt: new Date().toISOString().slice(0, 10),
      ...birthdayFields(req.body || {}),
    },
  });
  res.status(201).json({ data: member });
});

// Edit a church member's profile details (name, phone, gender, residence/area, bacenta, campus, first-timer status)
app.patch('/api/members/:id', requireTenantAuth, async (req: TenantRequest, res) => {
  try {
    const tenantId = resolveTargetTenantId(req);
    const existing = await prisma.member.findUnique({ where: { id: String(req.params.id) } });
    if (!existing || (req.userRole !== 'PLATFORM_ADMIN' && existing.tenantId !== tenantId)) {
      res.status(404).json({ error: 'Member not found' });
      return;
    }

    const { fullName, phoneNumber, gender, residence, bacentaId, campusId, isFirstTimer } = (req.body ||
      {}) as {
      fullName?: string;
      phoneNumber?: string;
      gender?: string;
      residence?: string;
      bacentaId?: string | null;
      campusId?: string | null;
      isFirstTimer?: boolean;
    };

    const nextName = fullName !== undefined ? String(fullName).trim() : existing.fullName;
    const nextPhone = phoneNumber !== undefined ? String(phoneNumber).trim() : existing.phoneNumber;
    if (!nextName || !nextPhone) {
      res.status(400).json({ error: 'Full name and phone number are required' });
      return;
    }

    const member = await prisma.member.update({
      where: { id: existing.id },
      data: {
        fullName: nextName,
        phoneNumber: nextPhone,
        ...(gender === 'Male' || gender === 'Female' ? { gender } : {}),
        ...(residence !== undefined ? { residence: String(residence).trim() || 'General' } : {}),
        ...(bacentaId !== undefined ? { bacentaId: asClientUuid(bacentaId) || null } : {}),
        ...(campusId !== undefined ? { campusId: asClientUuid(campusId) || null } : {}),
        ...(isFirstTimer !== undefined ? { isFirstTimer: Boolean(isFirstTimer) } : {}),
        ...birthdayFields(req.body || {}),
      },
    });

    // Keep linked team User logins and Partner profiles synced with updated name & phone
    const linkedServing = await prisma.servingMember.findMany({
      where: { tenantId: existing.tenantId, memberId: existing.id, userId: { not: null } },
      select: { userId: true },
    });
    const linkedUserIds = [...new Set(linkedServing.map((s) => s.userId).filter(Boolean))] as string[];
    await Promise.all([
      linkedUserIds.length > 0
        ? prisma.user.updateMany({
            where: { id: { in: linkedUserIds }, tenantId: existing.tenantId, role: { not: 'PLATFORM_ADMIN' } },
            data: { fullName: nextName, phoneNumber: nextPhone },
          })
        : Promise.resolve(),
      prisma.partner.updateMany({
        where: { tenantId: existing.tenantId, memberId: existing.id },
        data: { fullName: nextName, phoneNumber: nextPhone },
      }),
    ]);

    res.json({ data: member });
  } catch (err: unknown) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Could not update member information',
    });
  }
});

// Remove a member from (or restore them to) the church's member list. Records are kept.
app.patch('/api/members/:id/active', requireTenantAuth, async (req: TenantRequest, res) => {
  if (!['ADMIN', 'AIRPORT_HOD', 'PLATFORM_ADMIN'].includes(String(req.userRole))) {
    res.status(403).json({ error: 'Only Administration or the Head of Ushers & Airport Stars can change the member list' });
    return;
  }
  const tenantId = resolveTargetTenantId(req);
  const existing = await prisma.member.findUnique({ where: { id: String(req.params.id) } });
  if (!existing || (req.userRole !== 'PLATFORM_ADMIN' && existing.tenantId !== tenantId)) {
    res.status(404).json({ error: 'Member not found' });
    return;
  }
  const active = Boolean(req.body?.active);
  const member = await prisma.member.update({ where: { id: existing.id }, data: { isActive: active } });
  console.log(`[members] ${active ? 'restored' : 'removed'} ${member.id} by ${req.userRole}${req.body?.reason ? ` · reason: ${String(req.body.reason).slice(0, 120)}` : ''}`);
  res.json({ data: member });
});

app.post('/api/children', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId) {
    res.status(400).json({ error: 'Missing tenant scope' });
    return;
  }
  const { id, fullName, age, ageGroup, guardianName, guardianPhone, parentMemberId } = req.body;
  const clientId = asClientUuid(id);
  const child = await prisma.child.create({
    data: {
      ...(clientId ? { id: clientId } : {}),
      tenantId,
      fullName,
      age: Number(age),
      ageGroup,
      guardianName,
      guardianPhone,
      parentMemberId: asClientUuid(parentMemberId) || null,
      joinedAt: new Date().toISOString().slice(0, 10),
    },
  });
  res.status(201).json({ data: child });
});

// Delete a child for good (added by mistake or twice): Head of Children's Church or Administration.
// Their check-ins and follow-ups go with them. To keep history, mark the child as left instead.
const canManageChildren = (role?: string) => ['ADMIN', 'PLATFORM_ADMIN', 'CHILDREN_HOD'].includes(String(role || ''));

app.delete('/api/children/:id', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId || !canManageChildren(req.userRole)) {
    res.status(403).json({ error: 'Only the Head of Children’s Church or Administration can delete a child' });
    return;
  }
  try {
    const id = String(req.params.id || '');
    const child = await prisma.child.findFirst({ where: { id, tenantId } });
    if (!child) {
      res.json({ deleted: false, id });
      return;
    }
    const result = await prisma.$transaction(async (db) => {
      const att = await db.childAttendance.deleteMany({ where: { tenantId, childId: child.id } });
      await db.absenteeFollowup.deleteMany({ where: { tenantId, childId: child.id } });
      await db.child.delete({ where: { id: child.id } });
      return { checkIns: att.count };
    });
    res.json({ deleted: true, id, ...result });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Could not delete the child' });
  }
});

app.post('/api/services', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId) {
    res.status(400).json({ error: 'Missing tenant scope' });
    return;
  }
  const { id, title, serviceDate, category } = req.body;
  const clientId = asClientUuid(id);
  const srv = await prisma.service.create({
    data: {
      ...(clientId ? { id: clientId } : {}),
      tenantId,
      title,
      serviceDate,
      category: category || 'SUNDAY',
      createdBy: asClientUuid(req.userId) || null,
    },
  });
  res.status(201).json({ data: srv });
});

// Delete a service (Head of Ushers & Airport Stars, or Administration). Its member and children's
// check-ins go with it; money recorded for it stays in Finance, marked "service deleted".
const canDeleteService = (role?: string) => ['ADMIN', 'PLATFORM_ADMIN', 'AIRPORT_HOD'].includes(String(role || ''));

app.delete('/api/services/:id', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId || !canDeleteService(req.userRole)) {
    res.status(403).json({ error: 'Only Administration or the Head of Ushers & Airport Stars can delete a service' });
    return;
  }
  try {
    const id = String(req.params.id || '');
    const srv = await prisma.service.findFirst({ where: { id, tenantId } });
    if (!srv) {
      res.json({ deleted: false, id });
      return;
    }
    const result = await prisma.$transaction(async (db) => {
      const money = await db.financeTransaction.findMany({ where: { tenantId, serviceId: srv.id }, select: { id: true, description: true } });
      for (const tx of money) {
        const label = `${srv.title} · ${srv.serviceDate} (service deleted)`;
        await db.financeTransaction.update({
          where: { id: tx.id },
          data: { serviceId: null, description: tx.description ? `${tx.description} · ${label}` : label },
        });
      }
      const att = await db.serviceAttendance.deleteMany({ where: { tenantId, serviceId: srv.id } });
      const kids = await db.childAttendance.deleteMany({ where: { tenantId, serviceId: srv.id } });
      await db.service.delete({ where: { id: srv.id } });
      return { checkIns: att.count, children: kids.count, moneyKept: money.length };
    });
    res.json({ deleted: true, id, ...result });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Could not delete the service' });
  }
});

app.post('/api/attendance/member', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId) {
    res.status(400).json({ error: 'Missing tenant scope' });
    return;
  }
  const { serviceId, memberId, isServingCheckin, servingDepartmentId } = req.body;
  const record = await prisma.serviceAttendance.upsert({
    where: { serviceId_memberId: { serviceId, memberId } },
    update: {
      isServingCheckin: Boolean(isServingCheckin),
      servingDepartmentId: servingDepartmentId || null,
    },
    create: {
      tenantId,
      serviceId,
      memberId,
      isServingCheckin: Boolean(isServingCheckin),
      servingDepartmentId: servingDepartmentId || null,
      checkedInBy: req.userId,
    },
  });
  res.status(201).json({ data: record });
});

app.delete('/api/attendance/member', requireTenantAuth, async (req: TenantRequest, res) => {
  const { serviceId, memberId } = req.body;
  await prisma.serviceAttendance.deleteMany({
    where: { serviceId, memberId },
  });
  res.json({ ok: true });
});

app.post('/api/attendance/child', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId) {
    res.status(400).json({ error: 'Missing tenant scope' });
    return;
  }
  const { serviceId, childId } = req.body;
  const record = await prisma.childAttendance.upsert({
    where: { serviceId_childId: { serviceId, childId } },
    update: {},
    create: {
      tenantId,
      serviceId,
      childId,
      checkedInBy: req.userId,
    },
  });
  res.status(201).json({ data: record });
});

app.patch(
  '/api/attendance/child/checkout',
  requireTenantAuth,
  async (req: TenantRequest, res) => {
    const { serviceId, childId } = req.body;
    const existing = await prisma.childAttendance.findUnique({
      where: { serviceId_childId: { serviceId, childId } },
    });
    if (!existing) {
      res.status(404).json({ error: 'Child check-in record not found' });
      return;
    }
    const updated = await prisma.childAttendance.update({
      where: { id: existing.id },
      data: { checkedOutAt: existing.checkedOutAt ? null : new Date() },
    });
    res.json({ data: updated });
  }
);

// ─── 6. FINANCE & PARTNER REGISTER ────────────────────────────────────────────

app.post('/api/partners', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId) {
    res.status(400).json({ error: 'Missing tenant scope' });
    return;
  }
  const { id, memberId, fullName, phoneNumber, email, tierOrPledge, monthlyPledge, frequency } =
    req.body;
  const clientId = asClientUuid(id);
  const partner = await prisma.partner.create({
    data: {
      ...(clientId ? { id: clientId } : {}),
      tenantId,
      memberId: asClientUuid(memberId) || null,
      fullName,
      phoneNumber,
      email: email || '',
      tierOrPledge: tierOrPledge || 'Kingdom Partner',
      monthlyPledge: Number(monthlyPledge || 0),
      frequency: frequency || 'Monthly',
    },
  });
  res.status(201).json({ data: partner });
});

app.post(
  '/api/finance/service-income',
  requireTenantAuth,
  async (req: TenantRequest, res) => {
    const tenantId = resolveTargetTenantId(req);
    if (!tenantId) {
      res.status(400).json({ error: 'Missing tenant scope' });
      return;
    }
    const {
      id,
      serviceId,
      category,
      partnerId,
      memberId,
      amount,
      paymentMethod,
      referenceCode,
      description,
      transactionDate,
    } = req.body;

    const cleanServiceId = asClientUuid(serviceId) || null;
    if (category === 'OFFERTORY' && !cleanServiceId) {
      res.status(400).json({
        error: 'Offertory must be tied to a specific church service.',
      });
      return;
    }

    if (category === 'PARTNERSHIP' && !asClientUuid(partnerId)) {
      res.status(400).json({
        error: 'Partnership entries must be tied to a registered Partner.',
      });
      return;
    }

    const finDept = await prisma.department.findFirst({
      where: { tenantId, code: 'FINANCE' },
    });

    const clientId = asClientUuid(id);
    const tx = await prisma.financeTransaction.create({
      data: {
        ...(clientId ? { id: clientId } : {}),
        tenantId,
        type: 'INCOME',
        category,
        sourceScope: cleanServiceId ? 'SERVICE' : 'DEPARTMENT',
        serviceId: cleanServiceId,
        departmentId: finDept?.id ?? null,
        partnerId: category === 'PARTNERSHIP' ? asClientUuid(partnerId) || null : null,
        memberId: asClientUuid(memberId) || null,
        amount: Number(amount),
        paymentMethod: paymentMethod || 'Cash',
        referenceCode: referenceCode || '',
        description: description || (cleanServiceId ? `Service ${category}` : `${category}`),
        transactionDate,
        recordedBy: asClientUuid(req.userId) || null,
      },
    });
    res.status(201).json({ data: tx });
  }
);

/* ── Administrator corrects or deletes a money entry ───────────────────────────────────────────── */

const isChurchAdmin = (role?: string) => role === 'ADMIN' || role === 'PLATFORM_ADMIN';

/** A requisition's paid amount always equals the payouts still on record (safe to run more than once). */
async function recomputeRequisitionPaid(db: TxClient, tenantId: string, requisitionId: string | null) {
  if (!requisitionId) return;
  const reqRow = await db.requisition.findFirst({ where: { id: requisitionId, tenantId } });
  if (!reqRow) return;
  const paid = await db.financeTransaction.aggregate({
    where: { tenantId, requisitionId, type: 'EXPENSE' },
    _sum: { amount: true },
  });
  const amountPaid = Number(paid._sum.amount || 0);
  const ask = Math.max(0, reqRow.totalAmount - (reqRow.deptContributionAmount || 0));
  const status = amountPaid >= ask && ask > 0 ? 'PAID' : reqRow.status === 'PAID' ? 'APPROVED' : reqRow.status;
  await db.requisition.update({ where: { id: reqRow.id }, data: { amountPaid, status } });
}

app.patch('/api/finance/transactions/:id', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId || !isChurchAdmin(req.userRole)) {
    res.status(403).json({ error: 'Only the church Administrator can edit money entries' });
    return;
  }
  try {
    const id = String(req.params.id || '');
    const existing = await prisma.financeTransaction.findFirst({ where: { id, tenantId } });
    if (!existing) {
      res.status(404).json({ error: 'Entry not found' });
      return;
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const data: Record<string, unknown> = {};
    if (b.amount !== undefined) {
      const amount = Number(b.amount);
      if (!(amount > 0)) {
        res.status(400).json({ error: 'Amount must be more than zero' });
        return;
      }
      if (existing.category === 'REQUISITION_PAYOUT' && amount !== existing.amount) {
        res.status(400).json({ error: 'A requisition payout keeps its amount. You can fix its date and details.' });
        return;
      }
      data.amount = amount;
    }
    if (b.transactionDate !== undefined) {
      const d = String(b.transactionDate);
      if (!/^\d{4}-\d{2}-\d{2}/.test(d)) {
        res.status(400).json({ error: 'Pick a valid date' });
        return;
      }
      data.transactionDate = d.slice(0, 10);
    }
    if (b.category !== undefined) {
      const c = String(b.category);
      const okSwap = ['OFFERTORY', 'TITHE'].includes(existing.category) && ['OFFERTORY', 'TITHE'].includes(c);
      if (c !== existing.category && !okSwap) {
        res.status(400).json({ error: 'Only offertory and tithe can be switched' });
        return;
      }
      data.category = c;
    }
    if (b.serviceId !== undefined) {
      const sid = asClientUuid(b.serviceId) || null;
      if (sid) {
        const srv = await prisma.service.findFirst({ where: { id: sid, tenantId } });
        if (!srv) {
          res.status(400).json({ error: 'That service was not found' });
          return;
        }
      }
      data.serviceId = sid;
    }
    for (const k of ['paymentMethod', 'referenceCode', 'description', 'receivedFrom', 'incomeSource'] as const) {
      if (b[k] !== undefined) data[k] = b[k] === null ? null : String(b[k]).trim();
    }
    if (data.paymentMethod === '') delete data.paymentMethod;
    data.editedBy = asClientUuid(req.userId) || null;
    data.editedAt = new Date();
    data.editNote = String(b.editNote ?? '').slice(0, 300);
    const updated = await prisma.financeTransaction.update({ where: { id: existing.id }, data });
    res.json(updated);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Could not save the change' });
  }
});

app.delete('/api/finance/transactions/:id', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId || !isChurchAdmin(req.userRole)) {
    res.status(403).json({ error: 'Only the church Administrator can delete money entries' });
    return;
  }
  try {
    const id = String(req.params.id || '');
    const existing = await prisma.financeTransaction.findFirst({ where: { id, tenantId } });
    if (!existing) {
      // Already gone (for example removed by the phone's sync first): nothing to do.
      res.json({ deleted: false, id });
      return;
    }
    await prisma.$transaction(async (db) => {
      await db.financeTransaction.delete({ where: { id: existing.id } });
      await recomputeRequisitionPaid(db, tenantId, existing.requisitionId);
    });
    res.json({ deleted: true, id });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Could not delete the entry' });
  }
});

/* ── BENMP payments: corrected or deleted by Administration or the Tele Pastoring head ─────────── */

const canEditBenmp = (role?: string) => ['ADMIN', 'PLATFORM_ADMIN', 'TELE_HOD'].includes(String(role || ''));

app.patch('/api/benmp/payments/:id', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId || !canEditBenmp(req.userRole)) {
    res.status(403).json({ error: 'Only Administration or the Tele Pastoring head can edit BENMP payments' });
    return;
  }
  try {
    const existing = await prisma.benmpPayment.findFirst({ where: { id: String(req.params.id || ''), tenantId } });
    if (!existing) {
      res.status(404).json({ error: 'Payment not found' });
      return;
    }
    const b = (req.body || {}) as Record<string, unknown>;
    const data: Record<string, unknown> = {};
    if (b.amount !== undefined) {
      const amount = Number(b.amount);
      if (!(amount > 0)) {
        res.status(400).json({ error: 'Amount must be more than zero' });
        return;
      }
      data.amount = amount;
    }
    if (b.paidOn !== undefined) {
      const d = String(b.paidOn).slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) {
        res.status(400).json({ error: 'Pick a valid date' });
        return;
      }
      data.paidOn = d;
    }
    if (b.memberId !== undefined) {
      const mid = asClientUuid(b.memberId);
      const member = mid ? await prisma.member.findFirst({ where: { id: mid, tenantId }, select: { id: true } }) : null;
      if (!member) {
        res.status(400).json({ error: 'That member was not found' });
        return;
      }
      data.memberId = member.id;
    }
    if (b.paymentMethod !== undefined && String(b.paymentMethod).trim()) data.paymentMethod = String(b.paymentMethod).trim();
    if (b.note !== undefined) data.note = String(b.note ?? '').trim();
    data.editedBy = asClientUuid(req.userId) || null;
    data.editedAt = new Date();
    data.editNote = String(b.editNote ?? '').slice(0, 300);
    const updated = await prisma.benmpPayment.update({ where: { id: existing.id }, data });
    res.json(updated);
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Could not save the change' });
  }
});

app.delete('/api/benmp/payments/:id', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId || !canEditBenmp(req.userRole)) {
    res.status(403).json({ error: 'Only Administration or the Tele Pastoring head can delete BENMP payments' });
    return;
  }
  try {
    const id = String(req.params.id || '');
    const gone = await prisma.benmpPayment.deleteMany({ where: { id, tenantId } });
    res.json({ deleted: gone.count > 0, id });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Could not delete the payment' });
  }
});

app.post('/api/finance/expenses', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId) {
    res.status(400).json({ error: 'Missing tenant scope' });
    return;
  }
  const {
    id,
    serviceId,
    departmentId,
    requisitionId,
    amount,
    paymentMethod,
    referenceCode,
    description,
    transactionDate,
  } = req.body;

  const clientId = asClientUuid(id);
  const cleanServiceId = asClientUuid(serviceId) || null;
  const cleanDeptId = asClientUuid(departmentId) || null;
  const cleanReqId = asClientUuid(requisitionId) || null;

  // The church pool: partnership, confirmed bacenta money, midweek & special service collections and
  // other income. Sunday tithe and offertory are recorded only and never spent.
  const [partIn, unitIn, poolServiceIn, otherIn, spentSoFar] = await Promise.all([
    prisma.financeTransaction.aggregate({ where: { tenantId, type: 'INCOME', category: 'PARTNERSHIP' }, _sum: { amount: true } }),
    prisma.financeTransaction.aggregate({
      where: { tenantId, type: 'INCOME', sourceScope: { in: ['BACENTA_MEETING', 'CAMPUS_MEETING'] }, receiptStatus: 'RECEIVED' },
      _sum: { amount: true },
    }),
    prisma.financeTransaction.aggregate({
      where: {
        tenantId,
        type: 'INCOME',
        category: { in: ['OFFERTORY', 'TITHE'] },
        sourceScope: 'SERVICE',
        service: { category: { in: ['MIDWEEK', 'SPECIAL'] } },
      },
      _sum: { amount: true },
    }),
    prisma.financeTransaction.aggregate({ where: { tenantId, type: 'INCOME', category: 'OTHER_INCOME' }, _sum: { amount: true } }),
    prisma.financeTransaction.aggregate({ where: { tenantId, type: 'EXPENSE' }, _sum: { amount: true } }),
  ]);
  const available =
    Number(partIn._sum.amount || 0) +
    Number(unitIn._sum.amount || 0) +
    Number(poolServiceIn._sum.amount || 0) +
    Number(otherIn._sum.amount || 0) -
    Number(spentSoFar._sum.amount || 0);
  if (!(Number(amount) > 0)) {
    res.status(400).json({ error: 'Amount must be more than zero' });
    return;
  }
  if (Number(amount) > available) {
    res.status(409).json({
      error: `Not enough in the church pool. Only ${Math.max(0, available).toLocaleString('en-US')} is left to spend — Sunday tithe and offertory are never spent.`,
      available,
    });
    return;
  }

  const tx = await prisma.$transaction(async (db) => {
    const created = await db.financeTransaction.create({
      data: {
        ...(clientId ? { id: clientId } : {}),
        tenantId,
        type: 'EXPENSE',
        category: cleanReqId ? 'REQUISITION_PAYOUT' : 'OTHER_EXPENSE',
        sourceScope: cleanServiceId ? 'SERVICE' : 'DEPARTMENT',
        serviceId: cleanServiceId,
        departmentId: cleanDeptId,
        requisitionId: cleanReqId,
        amount: Number(amount),
        paymentMethod: paymentMethod || 'Cash',
        referenceCode: referenceCode || '',
        description,
        transactionDate,
        recordedBy: asClientUuid(req.userId) || null,
      },
    });

    if (requisitionId) {
      const reqRow = await db.requisition.findUnique({ where: { id: requisitionId } });
      if (reqRow) {
        // Finance pays what was asked of Administration: the total minus the department's own contribution.
        const ask = Math.max(0, reqRow.totalAmount - (reqRow.deptContributionAmount || 0));
        const nextPaid = Math.min(ask, reqRow.amountPaid + Number(amount));
        await db.requisition.update({
          where: { id: requisitionId },
          data: {
            amountPaid: nextPaid,
            status: nextPaid >= ask ? 'PAID' : reqRow.status,
          },
        });
      }
    }
    return created;
  });

  res.status(201).json({ data: tx });
});

// ─── 7. HOD "MORE" TAB (REQUISITIONS, WORKPLANS, CONTRIBUTIONS, TEAM) ─────────

app.post(
  '/api/departments/contributions',
  requireTenantAuth,
  async (req: TenantRequest, res) => {
    const tenantId = resolveTargetTenantId(req);
    if (!tenantId) {
      res.status(400).json({ error: 'Missing tenant scope' });
      return;
    }
    const {
      departmentId,
      memberId,
      amount,
      purpose,
      paymentMethod,
      referenceCode,
      contributionDate,
    } = req.body;

    const record = await prisma.$transaction(async (db) => {
      const contr = await db.deptContribution.create({
        data: {
          tenantId,
          departmentId,
          memberId,
          amount: Number(amount),
          purpose,
          paymentMethod: paymentMethod || 'Mobile Money',
          referenceCode: referenceCode || '',
          contributionDate,
          recordedBy: req.userId,
        },
      });
      await db.financeTransaction.create({
        data: {
          tenantId,
          type: 'INCOME',
          category: 'DEPT_CONTRIBUTION',
          sourceScope: 'DEPARTMENT',
          departmentId,
          memberId,
          amount: Number(amount),
          paymentMethod: paymentMethod || 'Mobile Money',
          referenceCode: referenceCode || '',
          description: `Dept Contribution: ${purpose}`,
          transactionDate: contributionDate,
          recordedBy: req.userId,
        },
      });
      return contr;
    });

    res.status(201).json({ data: record });
  }
);

app.post('/api/workplans', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId) {
    res.status(400).json({ error: 'Missing tenant scope' });
    return;
  }
  const { departmentId, monthLabel, title, items, deptContributionAmount } = req.body as {
    departmentId: string;
    monthLabel: string;
    title: string;
    items: { activity: string; itemName: string; quantity: number; unitCost: number }[];
    deptContributionAmount: number;
  };

  const totalRequested = items.reduce((s, i) => s + i.quantity * i.unitCost, 0);
  const wp = await prisma.workplan.create({
    data: {
      tenantId,
      departmentId,
      monthLabel,
      title,
      totalRequested,
      deptContributionAmount: Number(deptContributionAmount || 0),
      submittedBy: req.userId,
      items: {
        create: items.map((i) => ({
          activity: i.activity,
          itemName: i.itemName,
          quantity: i.quantity,
          unitCost: i.unitCost,
          totalCost: i.quantity * i.unitCost,
        })),
      },
    },
    include: { items: true },
  });
  res.status(201).json({ data: wp });
});

app.patch(
  '/api/workplans/:id/review',
  requireTenantAuth,
  async (req: TenantRequest, res) => {
    const { decision, approvedAmount, reviewNotes } = req.body;
    const updated = await prisma.workplan.update({
      where: { id: String(req.params.id) },
      data: {
        status: decision,
        totalApproved: decision === 'APPROVED' ? Number(approvedAmount) : 0,
        reviewNotes: reviewNotes || '',
      },
    });
    res.json({ data: updated });
  }
);

app.post('/api/requisitions', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId) {
    res.status(400).json({ error: 'Missing tenant scope' });
    return;
  }
  const { departmentId, workplanId, serviceId, title, items, deptContributionAmount } = req.body as {
    departmentId: string;
    workplanId?: string | null;
    serviceId?: string | null;
    title: string;
    items: { description: string; quantity: number; unitCost: number }[];
    deptContributionAmount?: number;
  };
  const count = await prisma.requisition.count({ where: { tenantId } });
  const totalAmount = items.reduce((s, i) => s + i.quantity * i.unitCost, 0);

  const created = await prisma.requisition.create({
    data: {
      tenantId,
      departmentId,
      workplanId: workplanId || null,
      serviceId: serviceId || null,
      requisitionNumber: `REQ-${1001 + count}`,
      title,
      itemsJson: items,
      totalAmount,
      deptContributionAmount: Math.min(totalAmount, Math.max(0, Number(deptContributionAmount || 0))),
      requestedBy: req.userId,
      requestedAt: new Date().toISOString().slice(0, 10),
    },
  });
  res.status(201).json({ data: created });
});

app.patch(
  '/api/requisitions/:id/review',
  requireTenantAuth,
  async (req: TenantRequest, res) => {
    const { decision, rejectionReason } = req.body;
    const updated = await prisma.requisition.update({
      where: { id: String(req.params.id) },
      data: {
        status: decision,
        rejectionReason: decision === 'REJECTED' ? rejectionReason || '' : '',
      },
    });
    res.json({ data: updated });
  }
);

// ─── 8. FELLOWSHIP ENGINE (BACENTAS & CAMPUSES) ───────────────────────────────

app.post('/api/fellowship/units', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId) {
    res.status(400).json({ error: 'Missing tenant scope' });
    return;
  }
  const {
    unitType,
    name,
    locationOrInstitution,
    meetingDay,
    leaderName,
    leaderPhone,
  } = req.body;

  const unit = await prisma.fellowshipUnit.create({
    data: {
      tenantId,
      unitType,
      name,
      locationOrInstitution,
      meetingDay: meetingDay || 'Wednesday 6:00 PM',
      leaderName,
      leaderPhone,
    },
  });
  res.status(201).json({ data: unit });
});

app.post('/api/fellowship/meetings', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId) {
    res.status(400).json({ error: 'Missing tenant scope' });
    return;
  }
  const {
    unitId,
    meetingDate,
    title,
    checkedInMemberIds,
    labourersCount,
    soulsWonCount,
    testimony,
  } = req.body as {
    unitId: string;
    meetingDate: string;
    title: string;
    checkedInMemberIds: string[];
    labourersCount: number;
    soulsWonCount: number;
    testimony: string;
  };

  const meeting = await prisma.fellowshipMeeting.create({
    data: {
      tenantId,
      unitId,
      meetingDate,
      title,
      labourersCount: Number(labourersCount || 1),
      soulsWonCount: Number(soulsWonCount || 0),
      testimony: testimony || '',
      submittedBy: req.userId,
      attendance: {
        create: (checkedInMemberIds || []).map((memberId) => ({
          tenantId,
          memberId,
        })),
      },
    },
  });
  res.status(201).json({ data: meeting });
});

app.post(
  '/api/fellowship/outreaches',
  requireTenantAuth,
  async (req: TenantRequest, res) => {
    const tenantId = resolveTargetTenantId(req);
    if (!tenantId) {
      res.status(400).json({ error: 'Missing tenant scope' });
      return;
    }
    const { unitId, outreachDate, location, labourersCount, soulsWonCount, testimony } =
      req.body;
    const outreach = await prisma.fellowshipOutreach.create({
      data: {
        tenantId,
        unitId,
        outreachDate,
        location: location || '',
        labourersCount: Number(labourersCount || 1),
        soulsWonCount: Number(soulsWonCount || 0),
        testimony,
        submittedBy: req.userId,
      },
    });
    res.status(201).json({ data: outreach });
  }
);

app.post('/api/fellowship/finance', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId) {
    res.status(400).json({ error: 'Missing tenant scope' });
    return;
  }
  const {
    unitId,
    unitName,
    unitType,
    category,
    amount,
    paymentMethod,
    referenceCode,
    transactionDate,
  } = req.body;

  const dept = await prisma.department.findFirst({
    where: {
      ...{
        tenantId,
        code: unitType === 'BACENTA' ? 'BACENTA' : 'CAMPUSES',
      },
    },
  });

  const tx = await prisma.financeTransaction.create({
    data: {
      tenantId,
      type: 'INCOME',
      category,
      sourceScope: unitType === 'BACENTA' ? 'BACENTA_MEETING' : 'CAMPUS_MEETING',
      departmentId: dept?.id ?? null,
      fellowshipUnitId: unitId,
      amount: Number(amount),
      paymentMethod: paymentMethod || 'Mobile Money',
      referenceCode: referenceCode || '',
      description: `${unitName} Meeting ${category}`,
      transactionDate,
      recordedBy: req.userId,
    },
  });
  res.status(201).json({ data: tx });
});

// ─── 9. TELE PASTORING, ABSENTEES & 4-WEEK SOULS ──────────────────────────────

app.post(
  '/api/tele-pastoring/reachouts',
  requireTenantAuth,
  async (req: TenantRequest, res) => {
    const tenantId = resolveTargetTenantId(req);
    if (!tenantId) {
      res.status(400).json({ error: 'Missing tenant scope' });
      return;
    }
    const {
      memberId,
      serviceId,
      mode,
      labourersCount,
      amountSpentOrSent,
      comment,
      reachoutDate,
    } = req.body;

    const record = await prisma.$transaction(async (db) => {
      let financeTxId: string | null = null;
      const numericAmount = Number(amountSpentOrSent || 0);

      if (numericAmount > 0) {
        const teleDept = await db.department.findFirst({
          where: { tenantId, code: 'TELE_PASTORING' },
        });
        const member = await db.member.findUnique({ where: { id: memberId } });
        const exp = await db.financeTransaction.create({
          data: {
            tenantId,
            type: 'EXPENSE',
            category: 'TELE_REACHOUT_EXPENSE',
            sourceScope: serviceId ? 'SERVICE' : 'DEPARTMENT',
            serviceId: serviceId || null,
            departmentId: teleDept?.id ?? null,
            memberId,
            amount: numericAmount,
            paymentMethod: mode === 'PHONE_CALL' ? 'Mobile Money' : 'Cash',
            description: `Tele-Pastoring ${
              mode === 'PHYSICAL_VISIT' ? 'Physical Visit' : 'Phone Support'
            } — ${member?.fullName ?? 'Member'}`,
            transactionDate: reachoutDate,
            recordedBy: req.userId,
          },
        });
        financeTxId = exp.id;
      }

      return db.teleReachout.create({
        data: {
          tenantId,
          memberId,
          serviceId: serviceId || null,
          mode,
          labourersCount:
            mode === 'PHYSICAL_VISIT' ? Math.max(1, Number(labourersCount || 1)) : null,
          amountSpent: numericAmount,
          comment,
          financeTransactionId: financeTxId,
          reachedBy: req.userId,
          reachoutDate,
        },
      });
    });

    res.status(201).json({ data: record });
  }
);

app.post('/api/souls/weeks', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId) {
    res.status(400).json({ error: 'Missing tenant scope' });
    return;
  }
  const { soulId, weekNumber, contactMode, attendedService, comment } = req.body;

  await prisma.$transaction(async (db) => {
    await db.soulFollowupWeek.upsert({
      where: { soulId_weekNumber: { soulId, weekNumber: Number(weekNumber) } },
      update: {
        contactMode,
        attendedService: Boolean(attendedService),
        comment,
        completedBy: req.userId,
        completedAt: new Date(),
      },
      create: {
        tenantId,
        soulId,
        weekNumber: Number(weekNumber),
        contactMode,
        attendedService: Boolean(attendedService),
        comment,
        completedBy: req.userId,
      },
    });

    const weeks = await db.soulFollowupWeek.findMany({ where: { soulId } });
    let nextStatus: SoulStatus = 'WEEK_1';
    if (weeks.length >= 4) {
      nextStatus = 'INTEGRATED';
    } else {
      const maxWeek = Math.max(...weeks.map((w) => w.weekNumber));
      const map: Record<number, SoulStatus> = {
        1: 'WEEK_1',
        2: 'WEEK_2',
        3: 'WEEK_3',
        4: 'INTEGRATED',
      };
      nextStatus = map[maxWeek] ?? 'WEEK_1';
    }

    await db.soulWon.update({
      where: { id: soulId },
      data: { status: nextStatus },
    });
  });

  res.json({ ok: true });
});

// ─── 10. MARZPAY MONTHLY SUBSCRIPTION COLLECTIONS & WEBHOOKS ──────────────────

function addOneCalendarMonth(from: Date): Date {
  const d = new Date(from);
  const day = d.getDate();
  d.setMonth(d.getMonth() + 1);
  if (d.getDate() < day) {
    d.setDate(0);
  }
  return d;
}

const serializeSubscriptionPayment = <T extends { amount: unknown }>(p: T) => ({
  ...p,
  amount: Number(p.amount),
});

function computeNextSubscriptionWindow(tenant: {
  subscriptionStatus: string;
  trialEndsAt: Date;
  subscriptionEndsAt: Date | null;
}): { periodStart: Date; periodEnd: Date } {
  const now = new Date();
  const currentEnd =
    tenant.subscriptionStatus === 'TRIALING' ? tenant.trialEndsAt : tenant.subscriptionEndsAt;
  const activeWindow =
    currentEnd &&
    currentEnd > now &&
    tenant.subscriptionStatus !== 'PAST_DUE' &&
    tenant.subscriptionStatus !== 'SUSPENDED';

  const periodStart = activeWindow ? currentEnd : now;
  const periodEnd = addOneCalendarMonth(periodStart);
  return { periodStart, periodEnd };
}

/**
 * Concurrency-safe, idempotent settlement of a MarzPay collection.
 * Ensures duplicate webhooks or simultaneous status polls never add two months for one payment.
 */
async function settleMarzPaySubscriptionPayment(
  paymentIdentifier: { reference?: string; marzpayUuid?: string },
  outcome: MarzPayStatusResult
) {
  const orConditions = [
    ...(paymentIdentifier.reference ? [{ referenceNumber: paymentIdentifier.reference }] : []),
    ...(paymentIdentifier.marzpayUuid ? [{ marzpayUuid: paymentIdentifier.marzpayUuid }] : []),
  ];
  if (orConditions.length === 0) return null;

  const existing = await prisma.subscriptionPayment.findFirst({
    where: { OR: orConditions },
  });
  if (!existing) return null;

  if (outcome.normalizedStatus === 'COMPLETED') {
    return prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.findUnique({ where: { id: existing.tenantId } });
      if (!tenant) return null;

      const now = new Date();
      const { periodStart, periodEnd } = computeNextSubscriptionWindow(tenant);

      // Atomic transition guard: only the first caller moving status != COMPLETED wins
      const claimed = await tx.subscriptionPayment.updateMany({
        where: { id: existing.id, status: { not: 'COMPLETED' } },
        data: {
          status: 'COMPLETED',
          periodStart,
          periodEnd,
          completedAt: now,
          failureReason: null,
          ...(outcome.providerTransactionId
            ? { providerReference: outcome.providerTransactionId }
            : {}),
        },
      });

      if (claimed.count === 1) {
        const updatedTenant = await tx.tenant.update({
          where: { id: tenant.id },
          data: {
            subscriptionStatus: 'ACTIVE',
            status: 'ACTIVE',
            subscriptionEndsAt: periodEnd,
            lastPaidAt: now,
          },
        });
        const updatedPayment = await tx.subscriptionPayment.findUnique({
          where: { id: existing.id },
        });
        return { payment: updatedPayment!, tenant: updatedTenant, newlySettled: true };
      }

      // Already settled by an earlier webhook/poll — update providerReference if newly available
      if (outcome.providerTransactionId && !existing.providerReference) {
        await tx.subscriptionPayment.update({
          where: { id: existing.id },
          data: { providerReference: outcome.providerTransactionId },
        });
      }
      const currentPayment = await tx.subscriptionPayment.findUnique({
        where: { id: existing.id },
      });
      return { payment: currentPayment!, tenant, newlySettled: false };
    });
  }

  if (outcome.normalizedStatus === 'FAILED' && existing.status !== 'COMPLETED') {
    await prisma.subscriptionPayment.updateMany({
      where: { id: existing.id, status: { not: 'COMPLETED' } },
      data: {
        status: 'FAILED',
        failureReason: outcome.failureReason || 'Payment failed or was cancelled.',
      },
    });
    const [updatedPayment, tenant] = await Promise.all([
      prisma.subscriptionPayment.findUnique({ where: { id: existing.id } }),
      prisma.tenant.findUnique({ where: { id: existing.tenantId } }),
    ]);
    return updatedPayment && tenant
      ? { payment: updatedPayment, tenant, newlySettled: false }
      : null;
  }

  const tenant = await prisma.tenant.findUnique({ where: { id: existing.tenantId } });
  return tenant ? { payment: existing, tenant, newlySettled: false } : null;
}

// Initiate monthly subscription payment via MarzPay (MTN MoMo, Airtel Money, or Card)
app.post(
  '/api/billing/subscription/collect',
  requireTenantAuth,
  async (req: TenantRequest, res) => {
    try {
      const tenantId = resolveTargetTenantId(req);
      if (!tenantId) {
        res.status(400).json({ error: 'Network Council accounts do not pay church subscriptions.' });
        return;
      }

      if (req.userRole !== 'ADMIN' && req.userRole !== 'PLATFORM_ADMIN') {
        res
          .status(403)
          .json({ error: 'Only the church administrator or lead pastor can manage subscription billing.' });
        return;
      }

      if (!isMarzPayConfigured()) {
        res.status(503).json({
          error:
            'MarzPay credentials are not configured on the server yet. Add MARZPAY_API_KEY and MARZPAY_API_SECRET.',
        });
        return;
      }

      const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
      if (!tenant) {
        res.status(404).json({ error: 'Church not found' });
        return;
      }

      const { method, phoneNumber } = (req.body || {}) as {
        method?: 'MTN_MOMO' | 'AIRTEL_MONEY' | 'VISA';
        phoneNumber?: string;
      };

      const requestedMethod: 'MTN_MOMO' | 'AIRTEL_MONEY' | 'VISA' =
        method === 'VISA' || method === 'AIRTEL_MONEY' || method === 'MTN_MOMO'
          ? method
          : 'MTN_MOMO';

      const targetInfo = normalizeMarzPayTarget({
        phoneInput: phoneNumber,
        tenantCountry: tenant.country,
        tenantCurrency: tenant.currency,
      });

      const resolvedMethod: 'MTN_MOMO' | 'AIRTEL_MONEY' | 'VISA' =
        requestedMethod === 'VISA'
          ? 'VISA'
          : targetInfo.inferredMethod || requestedMethod;

      const feeAmount = Math.max(500, Math.round(Number(tenant.monthlyFee) || 50000));
      const frontendOrigin = resolveFrontendOrigin(req);
      const callbackUrl = resolveMarzPayCallbackUrl(frontendOrigin);

      const init = await initiateMarzPayCollection({
        amount: feeAmount,
        method: resolvedMethod,
        phoneInput: phoneNumber,
        tenantId: tenant.id,
        tenantSlug: tenant.slug,
        churchName: tenant.name,
        tenantCountry: tenant.country,
        tenantCurrency: tenant.currency,
        callbackUrl,
      });

      const { periodStart, periodEnd } = computeNextSubscriptionWindow(tenant);

      const finalMethod: 'MTN_MOMO' | 'AIRTEL_MONEY' | 'VISA' =
        resolvedMethod === 'VISA'
          ? 'VISA'
          : init.provider?.toLowerCase().includes('airtel')
            ? 'AIRTEL_MONEY'
            : init.provider?.toLowerCase().includes('mtn')
              ? 'MTN_MOMO'
              : resolvedMethod;

      const pendingPayment = await prisma.subscriptionPayment.create({
        data: {
          tenantId: tenant.id,
          amount: init.amountRaw || feeAmount,
          currency: init.currency || tenant.currency || 'UGX',
          paymentMethod: finalMethod,
          referenceNumber: init.reference,
          marzpayUuid: init.marzpayUuid || null,
          phoneOrAccount: init.phoneNumber || '',
          status: 'PENDING',
          periodStart,
          periodEnd,
          recordedBy: req.userId || null,
        },
      });

      res.status(201).json({
        payment: serializeSubscriptionPayment(pendingPayment),
        marzpayStatus: init.marzpayStatus,
        redirectUrl: init.redirectUrl || null,
        sandboxMode: init.sandboxMode,
        message: init.message,
      });
    } catch (err: unknown) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not initiate MarzPay subscription payment.',
      });
    }
  }
);

// Poll status of an in-flight MarzPay subscription payment (confirms via DB + MarzPay GET /collect-money/{uuid})
app.get(
  '/api/billing/subscription/payments/:reference/status',
  requireTenantAuth,
  async (req: TenantRequest, res) => {
    try {
      const tenantId = resolveTargetTenantId(req);
      const refParam = String(req.params.reference || '').trim();
      if (!refParam) {
        res.status(400).json({ error: 'Missing payment reference' });
        return;
      }

      const payment = await prisma.subscriptionPayment.findFirst({
        where: {
          referenceNumber: refParam,
          ...(tenantId ? { tenantId } : {}),
        },
      });

      if (!payment) {
        res.status(404).json({ error: 'Subscription payment record not found' });
        return;
      }

      if (payment.status === 'PENDING' && payment.marzpayUuid && isMarzPayConfigured()) {
        try {
          const liveOutcome = await checkMarzPayCollectionStatus(payment.marzpayUuid);
          const settled = await settleMarzPaySubscriptionPayment(
            { reference: payment.referenceNumber, marzpayUuid: payment.marzpayUuid },
            liveOutcome
          );
          if (settled) {
            res.json({
              status: settled.payment.status,
              marzpayStatus: liveOutcome.rawStatus,
              payment: serializeSubscriptionPayment(settled.payment),
              tenant: serializeTenant(settled.tenant),
            });
            return;
          }
        } catch (pollErr) {
          console.warn('[MarzPay] Poll status warning:', pollErr);
        }
      }

      const tenant = await prisma.tenant.findUnique({ where: { id: payment.tenantId } });
      res.json({
        status: payment.status,
        marzpayStatus: payment.status.toLowerCase(),
        payment: serializeSubscriptionPayment(payment),
        tenant: tenant ? serializeTenant(tenant) : null,
      });
    } catch (err: unknown) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed checking subscription payment status',
      });
    }
  }
);

// List subscription payment history for the authenticated church
app.get('/api/billing/subscription/payments', requireTenantAuth, async (req: TenantRequest, res) => {
  const tenantId = resolveTargetTenantId(req);
  if (!tenantId) {
    res.json({ payments: [] });
    return;
  }
  const rows = await prisma.subscriptionPayment.findMany({
    where: { tenantId },
    orderBy: { createdAt: 'desc' },
  });
  res.json({ payments: rows.map(serializeSubscriptionPayment) });
});

// MarzPay webhook handler (supports both direct callback_url POSTs and dashboard-wrapped { data } events)
const handleMarzPayWebhook: express.RequestHandler = async (req, res) => {
  try {
    const rawBody = (req as express.Request & { rawBody?: string }).rawBody;
    if (!verifyMarzPayWebhookSignature(rawBody, req.headers)) {
      console.warn('[MarzPay Webhook] Invalid HMAC signature rejected.');
      res.status(401).json({ error: 'Invalid MarzPay signature' });
      return;
    }

    const parsed = parseMarzPayWebhookPayload((req.body || {}) as Record<string, unknown>);
    if (!parsed.reference && !parsed.marzpayUuid) {
      res.status(200).json({ received: true, ignored: true });
      return;
    }

    const result = await settleMarzPaySubscriptionPayment(
      { reference: parsed.reference, marzpayUuid: parsed.marzpayUuid },
      parsed
    );

    console.log(
      `[MarzPay Webhook] event=${parsed.eventType || parsed.rawStatus} ref=${parsed.reference || parsed.marzpayUuid} outcome=${parsed.normalizedStatus} settled=${Boolean(result?.newlySettled)}`
    );

    res.status(200).json({ received: true });
  } catch (err) {
    console.error('[MarzPay Webhook] Error processing callback:', err);
    res.status(200).json({ received: true });
  }
};

app.post('/api/webhooks/marzpay', handleMarzPayWebhook);
app.post('/webhooks/marzpay', handleMarzPayWebhook);

const PORT = Number(process.env.PORT) || 5000;

// ─── 9. OFFLINE-FIRST SYNC: every department's saved records → PostgreSQL ────
// The app saves on the phone first, then sends each change here. Records keep the id the
// phone gave them, so sending the same change twice is safe.

const SYNC_MODELS: Record<string, Prisma.ModelName> = {
  members: 'Member',
  children: 'Child',
  servingMembers: 'ServingMember',
  services: 'Service',
  serviceAttendance: 'ServiceAttendance',
  childAttendance: 'ChildAttendance',
  partners: 'Partner',
  deptContributions: 'DeptContribution',
  workplans: 'Workplan',
  requisitions: 'Requisition',
  financeTransactions: 'FinanceTransaction',
  fellowshipUnits: 'FellowshipUnit',
  fellowshipMeetings: 'FellowshipMeeting',
  fellowshipMeetingAttendance: 'FellowshipMeetingAttendance',
  fellowshipOutreaches: 'FellowshipOutreach',
  teleReachouts: 'TeleReachout',
  absenteeFollowups: 'AbsenteeFollowup',
  soulsWon: 'SoulWon',
  soulFollowupWeeks: 'SoulFollowupWeek',
  requisitionAccountabilities: 'RequisitionAccountability',
  discipleshipClasses: 'DiscipleshipClass',
  discipleshipEnrollments: 'DiscipleshipEnrollment',
  discipleshipAttendance: 'DiscipleshipAttendance',
  discipleshipSettings: 'DiscipleshipSettings',
  discipleshipCourses: 'DiscipleshipCourse',
  discipleshipLessons: 'DiscipleshipLesson',
  firstTimerFollowups: 'FirstTimerFollowup',
  benmpPayments: 'BenmpPayment',
  benmpPledges: 'BenmpPledge',
};

type SyncOp = { entity: string; op: 'upsert' | 'delete'; id: string; record?: Record<string, unknown> };
type ModelDelegate = {
  findUnique: (a: unknown) => Promise<Record<string, unknown> | null>;
  findFirst: (a: unknown) => Promise<Record<string, unknown> | null>;
  upsert: (a: unknown) => Promise<unknown>;
  update: (a: unknown) => Promise<unknown>;
  deleteMany: (a: unknown) => Promise<unknown>;
};
type TxClient = Prisma.TransactionClient;
const delegateFor = (db: TxClient, model: string) =>
  (db as unknown as Record<string, ModelDelegate>)[model.charAt(0).toLowerCase() + model.slice(1)];

const modelFields = (model: string) => Prisma.dmmf.datamodel.models.find((m) => m.name === model)?.fields ?? [];

/** Keep only real database columns and give each the type Postgres expects. */
const toColumns = (model: string, record: Record<string, unknown>) => {
  const data: Record<string, unknown> = {};
  for (const f of modelFields(model)) {
    if (f.kind === 'object' || !(f.name in record) || f.name === 'tenantId') continue;
    let v = record[f.name];
    if (v === undefined) continue;
    if (v === '' && !f.isRequired && f.type !== 'String') v = null;
    if (v !== null) {
      if (f.type === 'Int') v = Math.round(Number(v));
      else if (f.type === 'Float' || f.type === 'Decimal') v = Number(v);
      else if (f.type === 'Boolean') v = Boolean(v);
      else if (f.type === 'DateTime') {
        const d = new Date(String(v));
        if (Number.isNaN(d.getTime())) continue;
        v = d;
      }
    }
    data[f.name] = v;
  }
  return data;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function applySyncOp(db: TxClient, tenantId: string, op: SyncOp, role = ''): Promise<void> {
  const model = SYNC_MODELS[op.entity];
  if (!model) throw Object.assign(new Error(`Unknown record type: ${op.entity}`), { permanent: true });
  if (!UUID_RE.test(op.id)) throw Object.assign(new Error(`Record id ${op.id} is not a UUID`), { permanent: true });
  const delegate = delegateFor(db, model);
  const existing = await delegate.findUnique({ where: { id: op.id } });
  if (existing && existing.tenantId !== tenantId) {
    throw Object.assign(new Error('Record belongs to another church'), { permanent: true });
  }
  if (op.op === 'delete') {
    // Money entries can only be deleted by the church Administrator.
    if (model === 'FinanceTransaction' && existing && !['ADMIN', 'PLATFORM_ADMIN'].includes(role)) {
      throw Object.assign(new Error('Only the church Administrator can delete money entries'), { permanent: true });
    }
    if (model === 'Child' && existing && !['ADMIN', 'PLATFORM_ADMIN', 'CHILDREN_HOD'].includes(role)) {
      throw Object.assign(new Error('Only the Head of Children’s Church or Administration can delete a child'), { permanent: true });
    }
    if (model === 'Service' && existing && !['ADMIN', 'PLATFORM_ADMIN', 'AIRPORT_HOD'].includes(role)) {
      throw Object.assign(new Error('Only Administration or the Head of Ushers & Airport Stars can delete a service'), { permanent: true });
    }
    if (model === 'BenmpPayment' && existing && !['ADMIN', 'PLATFORM_ADMIN', 'TELE_HOD'].includes(role)) {
      throw Object.assign(new Error('Only Administration or the Tele Pastoring head can delete BENMP payments'), { permanent: true });
    }
    await delegate.deleteMany({ where: { id: op.id, tenantId } });
    if (model === 'FinanceTransaction' && existing) {
      await recomputeRequisitionPaid(db, tenantId, (existing as { requisitionId?: string | null }).requisitionId ?? null);
    }
    return;
  }
  const rec = { ...(op.record || {}) };
  if (model === 'Requisition' && Array.isArray(rec.items)) rec.itemsJson = rec.items;
  if (model === 'RequisitionAccountability' && Array.isArray(rec.items)) rec.itemsJson = rec.items;
  // One requisition at a time: a department must account for its last payout before asking again.
  if (model === 'Requisition' && !existing && rec.departmentId) {
    const unaccounted = await db.requisition.findFirst({
      where: {
        tenantId,
        departmentId: String(rec.departmentId),
        status: 'PAID',
        OR: [{ accountability: null }, { accountability: { status: 'QUERIED' } }],
      },
      select: { requisitionNumber: true },
    });
    if (unaccounted) {
      throw Object.assign(new Error(`Account for ${unaccounted.requisitionNumber} before sending a new requisition`), { permanent: true });
    }
  }
  const data = toColumns(model, rec);
  delete data.id;
  // Bacenta/Campus money only counts once Finance confirms they received it. Leaders can't confirm their own.
  if (model === 'FinanceTransaction' && ['BACENTA_MEETING', 'CAMPUS_MEETING'].includes(String(rec.sourceScope))) {
    const canConfirm = ['FINANCE_HOD', 'FINANCE_OFFICER', 'ADMIN', 'PLATFORM_ADMIN'].includes(role);
    if (!canConfirm) {
      if (existing) {
        data.receiptStatus = existing.receiptStatus;
        data.confirmedBy = existing.confirmedBy ?? null;
        data.confirmedAt = existing.confirmedAt ?? null;
        data.isVerified = existing.isVerified;
      } else {
        data.receiptStatus = 'PENDING';
        data.confirmedBy = null;
        data.confirmedAt = null;
        data.isVerified = false;
      }
    }
  }
  // A Bacenta/Campus can arrive before its leader's login exists on the server (the login is created
  // separately). Save the unit without the link for now; the login request links it when it lands.
  let leaderId: string | null = null;
  if (model === 'FellowshipUnit' && typeof data.leaderUserId === 'string' && data.leaderUserId) {
    const leader = await db.user.findFirst({ where: { id: data.leaderUserId, tenantId }, select: { id: true } });
    if (leader) leaderId = leader.id;
    else data.leaderUserId = null;
  }
  try {
    await delegate.upsert({ where: { id: op.id }, create: { ...data, id: op.id, tenantId }, update: data });
  } catch (err) {
    // Same check-in recorded on another phone under a different id: update that row instead.
    const target = (err as { code?: string; meta?: { target?: string[] | string } }).meta?.target;
    if ((err as { code?: string }).code !== 'P2002' || !Array.isArray(target)) throw err;
    const where: Record<string, unknown> = { tenantId };
    for (const col of target) {
      const field = modelFields(model).find((f) => f.name === col || f.dbName === col);
      if (field) where[field.name] = data[field.name];
    }
    const twin = await delegate.findFirst({ where });
    if (!twin) throw err;
    await delegate.update({ where: { id: twin.id }, data });
  }
  if (model === 'FellowshipUnit' && leaderId) {
    // The leader's dashboard opens on the unit they lead.
    await db.user.update({ where: { id: leaderId }, data: { fellowshipUnitId: op.id } });
  }
  if (model === 'Workplan' && Array.isArray(rec.items)) {
    await db.workplanItem.deleteMany({ where: { workplanId: op.id } });
    const items = (rec.items as Record<string, unknown>[]).map((it) => ({
      ...(typeof it.id === 'string' && UUID_RE.test(it.id) ? { id: it.id } : {}),
      workplanId: op.id,
      activity: String(it.activity ?? ''),
      itemName: String(it.itemName ?? ''),
      quantity: Math.round(Number(it.quantity ?? 0)),
      unitCost: Number(it.unitCost ?? 0),
      totalCost: Number(it.totalCost ?? Number(it.quantity ?? 0) * Number(it.unitCost ?? 0)),
    }));
    if (items.length) await db.workplanItem.createMany({ data: items });
  }
}

app.post('/api/sync', requireTenantAuth, async (req: TenantRequest, res) => {
  const ops = (Array.isArray(req.body?.ops) ? req.body.ops : []).slice(0, 100) as (SyncOp & { tenantId?: string })[];
  const results: { ok: boolean; retry?: boolean; error?: string }[] = [];
  for (const op of ops) {
    const tenantId =
      req.userRole === 'PLATFORM_ADMIN' ? String(op.record?.tenantId || op.tenantId || req.tenantId || '') : req.tenantId || '';
    if (!tenantId) {
      results.push({ ok: false, error: 'Missing church' });
      continue;
    }
    try {
      await prisma.$transaction((db) => applySyncOp(db, tenantId, op, req.userRole || ''));
      results.push({ ok: true });
    } catch (err) {
      const code = (err as { code?: string }).code || '';
      const name = err instanceof Error ? err.constructor.name : '';
      const permanent = Boolean((err as { permanent?: boolean }).permanent);
      // Try again later when a linked record (service, member, department…) hasn't arrived yet
      // (P2003) or the database is briefly unreachable. Bad data is reported straight away.
      const transient =
        ['P2003', 'P2025', 'P2024', 'P2034', 'P1001', 'P1002', 'P1008', 'P1017'].includes(code) ||
        ['PrismaClientInitializationError', 'PrismaClientRustPanicError', 'PrismaClientUnknownRequestError'].includes(name);
      results.push({ ok: false, retry: !permanent && transient, error: err instanceof Error ? err.message.trim().split('\n').slice(-1)[0] : 'Failed' });
      console.error(`[sync] ${op.op} ${op.entity} ${op.id} failed:`, err instanceof Error ? err.message : err);
    }
  }
  res.json({ results });
});


// ─── 10. RECEIPTS (accountability photos) → Supabase Storage ─────────────────
const RECEIPT_BUCKET = 'receipts';
let receiptBucketReady = false;
const ensureReceiptBucket = async () => {
  if (receiptBucketReady || !supabaseAdmin) return;
  const { data } = await supabaseAdmin.storage.getBucket(RECEIPT_BUCKET);
  if (!data) {
    await supabaseAdmin.storage.createBucket(RECEIPT_BUCKET, { public: false, fileSizeLimit: 8 * 1024 * 1024 });
  }
  receiptBucketReady = true;
};

app.post('/api/receipts', requireTenantAuth, async (req: TenantRequest, res) => {
  if (!supabaseAdmin) {
    res.status(503).json({ error: 'Receipt storage is not configured (SUPABASE_SERVICE_ROLE_KEY missing)' });
    return;
  }
  const tenantId = resolveTargetTenantId(req);
  const { dataUrl, fileName } = req.body as { dataUrl?: string; fileName?: string };
  const m = /^data:([\w/+.-]+);base64,(.+)$/.exec(dataUrl || '');
  if (!tenantId || !m) {
    res.status(400).json({ error: 'Send the receipt as a data URL' });
    return;
  }
  const contentType = m[1];
  if (!/^image\/|^application\/pdf$/.test(contentType)) {
    res.status(400).json({ error: 'Receipts must be a photo or a PDF' });
    return;
  }
  const buffer = Buffer.from(m[2], 'base64');
  if (buffer.length > 8 * 1024 * 1024) {
    res.status(413).json({ error: 'Receipt is larger than 8 MB' });
    return;
  }
  await ensureReceiptBucket();
  const ext = contentType === 'application/pdf' ? 'pdf' : contentType.split('/')[1]?.replace('jpeg', 'jpg') || 'jpg';
  const safe = String(fileName || 'receipt').replace(/[^\w.-]+/g, '-').slice(0, 40);
  const path = `${tenantId}/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}-${safe}.${ext}`.replace(/\.(\w+)\.(\w+)$/, '.$2');
  const { error } = await supabaseAdmin.storage.from(RECEIPT_BUCKET).upload(path, buffer, { contentType, upsert: false });
  if (error) {
    res.status(500).json({ error: `Could not store the receipt: ${error.message}` });
    return;
  }
  res.status(201).json({ path });
});

app.get('/api/receipts/url', requireTenantAuth, async (req: TenantRequest, res) => {
  const path = String(req.query.path || '');
  const tenantId = resolveTargetTenantId(req);
  if (!supabaseAdmin || !path || (req.userRole !== 'PLATFORM_ADMIN' && !path.startsWith(`${tenantId}/`))) {
    res.status(404).json({ error: 'Receipt not found' });
    return;
  }
  const { data, error } = await supabaseAdmin.storage.from(RECEIPT_BUCKET).createSignedUrl(path, 60 * 60);
  if (error || !data) {
    res.status(404).json({ error: 'Receipt not found' });
    return;
  }
  res.json({ url: data.signedUrl });
});

// JSON error responses for anything a route throws (see the async wrapper at the top).
app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  void _next;
  console.error('[route error]', err);
  if (res.headersSent) return;
  res.status(500).json({ error: err instanceof Error ? err.message : 'Server error' });
});

app.listen(PORT, () => {
  console.log(`Open Church Backend (Prisma + Supabase Postgres) running on http://localhost:${PORT}`);
});
