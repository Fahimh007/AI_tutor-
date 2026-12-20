import { useEffect, useId, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { Eye, EyeOff, Loader2, LogIn } from "lucide-react";
import { useAuthStore } from "../stores/auth-store";
import { redirectFromState } from "../lib/navigation";
import { AuthLayout } from "../components/layout/AuthLayout";

export function LoginPage() {
  const uid = useId();
  const location = useLocation();
  const status = useAuthStore((state) => state.status);
  const config = useAuthStore((state) => state.config);
  const login = useAuthStore((state) => state.login);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = "Sign in · The Study";
  }, []);

  const destination = redirectFromState(location.state) ?? "/";
  if (status === "authenticated") return <Navigate to={destination} replace />;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setFormError(null);
    const nextErrors: { email?: string; password?: string } = {};
    const cleanEmail = email.trim();
    if (!cleanEmail) nextErrors.email = "Enter your email address.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) nextErrors.email = "Enter a valid email address.";
    if (!password) nextErrors.password = "Enter your password.";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setBusy(true);
    try {
      await login({ email: cleanEmail, password });
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Sign in failed. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthLayout>
      <div className="animate-rise">
        <p className="eyebrow">Welcome back</p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.02em] text-ink sm:text-4xl">
          Sign in to The Study
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Pick up your conversations, course materials and citations where you left them.
        </p>

        <form onSubmit={(event) => void handleSubmit(event)} noValidate className="mt-7 space-y-4">
          {formError ? (
            <p role="alert" className="rounded-xl border border-danger/30 bg-danger-soft/60 px-3.5 py-2.5 text-sm leading-relaxed text-ink-soft">
              {formError}
            </p>
          ) : null}

          <div>
            <label htmlFor={`${uid}-email`} className="label">
              Email
            </label>
            <input
              id={`${uid}-email`}
              name="email"
              type="email"
              inputMode="email"
              className="field"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setErrors((current) => ({ ...current, email: undefined }));
              }}
              placeholder="you@school.edu"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              disabled={busy}
              aria-invalid={errors.email ? true : undefined}
              aria-describedby={errors.email ? `${uid}-email-error` : undefined}
            />
            {errors.email ? (
              <p id={`${uid}-email-error`} role="alert" className="field-error">
                {errors.email}
              </p>
            ) : null}
          </div>

          <div>
            <label htmlFor={`${uid}-password`} className="label">
              Password
            </label>
            <div className="relative">
              <input
                id={`${uid}-password`}
                name="password"
                type={showPassword ? "text" : "password"}
                className="field pr-12"
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setErrors((current) => ({ ...current, password: undefined }));
                }}
                autoComplete="current-password"
                required
                disabled={busy}
                aria-invalid={errors.password ? true : undefined}
                aria-describedby={errors.password ? `${uid}-password-error` : undefined}
              />
              <button
                type="button"
                className="icon-btn absolute right-1.5 top-1/2 -translate-y-1/2"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                aria-controls={`${uid}-password`}
                title={showPassword ? "Hide password" : "Show password"}
                disabled={busy}
              >
                {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
              </button>
            </div>
            {errors.password ? (
              <p id={`${uid}-password-error`} role="alert" className="field-error">
                {errors.password}
              </p>
            ) : null}
          </div>

          <button type="submit" className="btn btn-primary w-full" disabled={busy}>
            {busy ? (
              <Loader2 size={17} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <LogIn size={17} aria-hidden="true" />
            )}
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>

        {config?.allowRegistration !== false ? (
          <p className="mt-6 text-center text-sm text-muted">
            New to The Study?{" "}
            <Link
              to="/register"
              state={location.state}
              className="font-semibold text-teal underline decoration-teal/40 underline-offset-4 transition-colors duration-150 hover:decoration-teal"
            >
              Create an account
            </Link>
          </p>
        ) : (
          <p className="mt-6 text-center text-sm text-muted">
            Need an account? Ask your administrator — registration is closed on this server.
          </p>
        )}
      </div>
    </AuthLayout>
  );
}
