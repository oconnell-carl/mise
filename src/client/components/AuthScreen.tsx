import { useState, type FormEvent, type ReactNode } from 'react';
import { ChevronLeft, KeyRound, Lock, Mail, ShieldCheck, User } from 'lucide-react';
import type { LoginRequest, PublicUser, RegisterRequest } from '../../shared/types.js';
import { ApiError, api } from '../api.js';
import {
  NoticeBanner,
  PrimaryButton,
  SegmentedControl,
  type SegmentOption,
} from './ui/index.js';

export type AuthMode = 'login' | 'register';

export const AUTH_PASSWORD_MIN_LENGTH = 8;
export const AUTH_PASSWORD_MAX_LENGTH = 128;
export const AUTH_DISPLAY_NAME_MAX_LENGTH = 80;
export const AUTH_EMAIL_MAX_LENGTH = 254;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface AuthFormDraft {
  email: string;
  password: string;
  displayName: string;
  inviteCode: string;
}

export interface AuthFieldErrors {
  email?: string;
  password?: string;
  displayName?: string;
  inviteCode?: string;
}

export type AuthFormValidationResult =
  | { ok: true; mode: 'login'; payload: LoginRequest }
  | { ok: true; mode: 'register'; payload: RegisterRequest }
  | { ok: false; fieldErrors: AuthFieldErrors; summary: string };

export function validateAuthForm(
  mode: AuthMode,
  draft: AuthFormDraft,
  inviteCodeRequired: boolean
): AuthFormValidationResult {
  const fieldErrors: AuthFieldErrors = {};
  const email = draft.email.trim().toLowerCase();
  const displayName = draft.displayName.trim();
  const inviteCode = draft.inviteCode.trim();

  if (!email || email.length > AUTH_EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(email)) {
    fieldErrors.email = 'Please enter a valid email address.';
  }

  if (mode === 'login') {
    if (!draft.password) {
      fieldErrors.password = 'Please enter your password.';
    }
  } else {
    if (!displayName || displayName.length > AUTH_DISPLAY_NAME_MAX_LENGTH) {
      fieldErrors.displayName = `Please enter a display name (1–${AUTH_DISPLAY_NAME_MAX_LENGTH} characters).`;
    }
    if (
      draft.password.length < AUTH_PASSWORD_MIN_LENGTH ||
      draft.password.length > AUTH_PASSWORD_MAX_LENGTH
    ) {
      fieldErrors.password = `Password must be ${AUTH_PASSWORD_MIN_LENGTH}–${AUTH_PASSWORD_MAX_LENGTH} characters.`;
    }
    if (inviteCodeRequired && !inviteCode) {
      fieldErrors.inviteCode = 'Please enter your household invite code.';
    }
  }

  const firstError =
    fieldErrors.displayName ??
    fieldErrors.email ??
    fieldErrors.password ??
    fieldErrors.inviteCode;

  if (firstError) {
    return { ok: false, fieldErrors, summary: firstError };
  }

  if (mode === 'login') {
    return { ok: true, mode: 'login', payload: { email, password: draft.password } };
  }

  const payload: RegisterRequest = {
    email,
    password: draft.password,
    displayName,
    ...(inviteCodeRequired ? { inviteCode } : {}),
  };
  return { ok: true, mode: 'register', payload };
}

export function formatAuthErrorMessage(err: unknown, mode: AuthMode): string {
  if (err instanceof ApiError) {
    if (err.status >= 500) {
      return 'Could not reach mise right now. Please try again in a moment.';
    }
    if (err.message.trim().length > 0 && !/^(HTTP|Request failed)/i.test(err.message.trim())) {
      return err.message;
    }
    return mode === 'login'
      ? 'Could not sign in. Please check your email and password.'
      : 'Could not create your account. Please check your details and try again.';
  }
  return 'Could not connect to mise. Check your connection and try again.';
}

const AUTH_MODE_OPTIONS: ReadonlyArray<SegmentOption<AuthMode>> = [
  { value: 'login', label: 'Sign In' },
  { value: 'register', label: 'Create Account' },
];

const MODE_COPY: Record<
  AuthMode,
  {
    heading: string;
    subtitle: string;
    passwordAutoComplete: 'current-password' | 'new-password';
    passwordPlaceholder: string;
    submitIdle: string;
    submitPending: string;
  }
> = {
  login: {
    heading: 'Welcome back to your kitchen',
    subtitle:
      'Sign in to pick up your weekly meal plan, saved recipes, and grocery list right where you left off.',
    passwordAutoComplete: 'current-password',
    passwordPlaceholder: 'Your password',
    submitIdle: 'Sign In',
    submitPending: 'Signing in…',
  },
  register: {
    heading: 'Set up your kitchen account',
    subtitle:
      'Keep your own weekly budget, Irish supermarket prices, recipes, and grocery check-offs saved on every device.',
    passwordAutoComplete: 'new-password',
    passwordPlaceholder: 'At least 8 characters',
    submitIdle: 'Create Account',
    submitPending: 'Creating account…',
  },
};

interface AuthFieldProps {
  id: string;
  name: string;
  label: string;
  type: 'text' | 'email' | 'password';
  autoComplete: string;
  inputMode?: 'email' | 'text';
  value: string;
  placeholder: string;
  minLength?: number;
  maxLength?: number;
  icon: ReactNode;
  error?: string;
  hint?: string;
  onChange: (value: string) => void;
}

function AuthField({
  id,
  name,
  label,
  type,
  autoComplete,
  inputMode,
  value,
  placeholder,
  minLength,
  maxLength,
  icon,
  error,
  hint,
  onChange,
}: AuthFieldProps) {
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-xs font-medium text-umber">
        {label}
      </label>
      <div className="relative">
        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ash">
          {icon}
        </span>
        <input
          id={id}
          name={name}
          type={type}
          inputMode={inputMode}
          autoComplete={autoComplete}
          required
          minLength={minLength}
          maxLength={maxLength}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          aria-invalid={Boolean(error)}
          aria-describedby={describedBy}
          className={`h-11 w-full rounded-xl border bg-linen pl-10 pr-3.5 text-base text-ink placeholder:text-ash transition-colors duration-150 focus:bg-ivory focus:outline-none sm:text-sm ${
            error ? 'border-danger focus:border-danger' : 'border-rule focus:border-ink'
          }`}
        />
      </div>
      {error ? (
        <p id={`${id}-error`} className="text-xs font-medium text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-[11px] text-ash">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export interface AuthScreenProps {
  inviteCodeRequired: boolean;
  initialMode?: AuthMode;
  notice?: string | null;
  noticeTone?: 'success' | 'error';
  onAuthenticated: (user: PublicUser, mode: AuthMode) => Promise<void> | void;
  onDismiss?: () => void;
}

export function AuthScreen({
  inviteCodeRequired,
  initialMode = 'login',
  notice = null,
  noticeTone = 'error',
  onAuthenticated,
  onDismiss,
}: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [fieldErrors, setFieldErrors] = useState<AuthFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [dismissedNotice, setDismissedNotice] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const visibleNotice = notice && notice !== dismissedNotice ? notice : null;
  const copy = MODE_COPY[mode];

  const handleModeChange = (nextMode: AuthMode) => {
    setMode(nextMode);
    setFieldErrors({});
    setFormError(null);
  };

  const clearFieldError = (field: keyof AuthFieldErrors) => {
    if (fieldErrors[field]) {
      setFieldErrors((prev) => ({ ...prev, [field]: undefined }));
    }
    if (formError) {
      setFormError(null);
    }
  };

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (submitting) return;

    const validation = validateAuthForm(
      mode,
      { email, password, displayName, inviteCode },
      inviteCodeRequired
    );
    if (!validation.ok) {
      setFieldErrors(validation.fieldErrors);
      setFormError(validation.summary);
      return;
    }

    setFieldErrors({});
    setFormError(null);
    setSubmitting(true);

    try {
      const response =
        validation.mode === 'login'
          ? await api.login(validation.payload)
          : await api.register(validation.payload);
      await onAuthenticated(response.user, validation.mode);
    } catch (err) {
      setFormError(formatAuthErrorMessage(err, mode));
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh bg-linen text-ink">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-4 py-8 sm:px-6 sm:py-12">
        {onDismiss && (
          <div className="mb-4">
            <button
              type="button"
              onClick={onDismiss}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rule bg-ivory px-3 py-1.5 text-xs font-medium text-umber shadow-[var(--shadow-card)] transition-colors duration-150 hover:bg-stone hover:text-ink"
            >
              <ChevronLeft className="h-4 w-4 stroke-[1.75]" />
              Back to kitchen
            </button>
          </div>
        )}

        <header className="mb-6 space-y-2 text-center">
          <div className="inline-flex items-baseline gap-1 font-display text-4xl font-semibold tracking-tight text-ink">
            mise
            <span className="h-2 w-2 rounded-full bg-copper" aria-hidden="true" />
          </div>
          <h1 className="font-display text-2xl font-medium tracking-tight text-ink">
            {copy.heading}
          </h1>
          <p className="mx-auto max-w-xs text-xs leading-relaxed text-umber">{copy.subtitle}</p>
        </header>

        {visibleNotice && (
          <div className="mb-4">
            <NoticeBanner
              tone={noticeTone}
              message={visibleNotice}
              onDismiss={() => setDismissedNotice(notice)}
            />
          </div>
        )}

        <section
          aria-label="Account authentication"
          className="space-y-5 rounded-2xl border border-rule bg-ivory p-5 shadow-[var(--shadow-raised)] sm:p-6"
        >
          <SegmentedControl
            options={AUTH_MODE_OPTIONS}
            value={mode}
            onChange={handleModeChange}
            fullWidth
          />

          <form onSubmit={handleSubmit} noValidate className="space-y-4">
            {formError && (
              <div
                role="alert"
                className="rounded-xl border border-danger/25 bg-danger-soft px-3.5 py-2.5 text-xs font-medium leading-relaxed text-danger"
              >
                {formError}
              </div>
            )}

            {mode === 'register' && (
              <AuthField
                id="auth-display-name"
                name="displayName"
                label="Display name"
                type="text"
                autoComplete="name"
                value={displayName}
                placeholder="e.g. Aoife"
                maxLength={AUTH_DISPLAY_NAME_MAX_LENGTH}
                icon={<User className="h-4 w-4 stroke-[1.5]" />}
                error={fieldErrors.displayName}
                onChange={(val) => {
                  setDisplayName(val);
                  clearFieldError('displayName');
                }}
              />
            )}

            <AuthField
              id="auth-email"
              name="email"
              label="Email"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              placeholder="you@example.com"
              maxLength={AUTH_EMAIL_MAX_LENGTH}
              icon={<Mail className="h-4 w-4 stroke-[1.5]" />}
              error={fieldErrors.email}
              onChange={(val) => {
                setEmail(val);
                clearFieldError('email');
              }}
            />

            <AuthField
              id="auth-password"
              name="password"
              label="Password"
              type="password"
              autoComplete={copy.passwordAutoComplete}
              value={password}
              placeholder={copy.passwordPlaceholder}
              minLength={mode === 'register' ? AUTH_PASSWORD_MIN_LENGTH : undefined}
              maxLength={AUTH_PASSWORD_MAX_LENGTH}
              icon={<Lock className="h-4 w-4 stroke-[1.5]" />}
              error={fieldErrors.password}
              hint={
                mode === 'register'
                  ? `Use at least ${AUTH_PASSWORD_MIN_LENGTH} characters.`
                  : undefined
              }
              onChange={(val) => {
                setPassword(val);
                clearFieldError('password');
              }}
            />

            {mode === 'register' && inviteCodeRequired && (
              <AuthField
                id="auth-invite-code"
                name="inviteCode"
                label="Invite code"
                type="text"
                autoComplete="off"
                value={inviteCode}
                placeholder="Shared household invite code"
                icon={<KeyRound className="h-4 w-4 stroke-[1.5]" />}
                error={fieldErrors.inviteCode}
                hint="Ask your host for the household invite code to create an account."
                onChange={(val) => {
                  setInviteCode(val);
                  clearFieldError('inviteCode');
                }}
              />
            )}

            <PrimaryButton type="submit" size="lg" disabled={submitting} className="mt-1 w-full">
              {submitting ? copy.submitPending : copy.submitIdle}
            </PrimaryButton>
          </form>
        </section>

        <div className="mt-5 flex items-center justify-center gap-2 text-center text-[11px] text-umber">
          <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-herb-soft text-herb">
            <ShieldCheck className="h-3.5 w-3.5 stroke-[1.75]" />
          </span>
          <span>Sessions stay signed in for 30 days using secure cookies.</span>
        </div>
      </div>
    </div>
  );
}
