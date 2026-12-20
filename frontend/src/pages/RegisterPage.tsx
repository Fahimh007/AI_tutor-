import { useEffect, useId, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { Eye, EyeOff, GraduationCap, Loader2, UserPlus } from "lucide-react";
import type { EducationLevel } from "@ai-tutor/shared";
import { useAuthStore } from "../stores/auth-store";
import { redirectFromState } from "../lib/navigation";
import { AuthLayout } from "../components/layout/AuthLayout";

const EDUCATION_OPTIONS: Array<{ value: EducationLevel; label: string }> = [
  { value: "middle_school", label: "Middle school" },
  { value: "high_school", label: "High school" },
  { value: "undergraduate", label: "Undergraduate" },
  { value: "graduate", label: "Graduate" },
  { value: "self_learner", label: "Self-directed learner" },
];

export function RegisterPage() {
  const uid = useId();
  const location = useLocation();
  const status = useAuthStore((state) => state.status);
  const config = useAuthStore((state) => state.config);
  const register = useAuthStore((state) => state.register);

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState<"student" | "teacher">("student");
  const [educationLevel, setEducationLevel] = useState<EducationLevel | "">("");
  const [errors, setErrors] = useState<{ displayName?: string; email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = "Create account · The Study";
  }, []);

  const destination = redirectFromState(location.state) ?? "/";
  if (status === "authenticated") return <Navigate to={destination} replace />;

  const registrationClosed = config?.allowRegistration === false;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setFormError(null);
    const nextErrors: { displayName?: string; email?: string; password?: string } = {};
    if (displayName.trim().length < 2) nextErrors.displayName = "Enter your name (at least 2 characters).";
    const cleanEmail = email.trim();
    if (!cleanEmail) nextErrors.email = "Enter your email address.";
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) nextErrors.email = "Enter a valid email address.";
    if (password.length < 8) nextErrors.password = "Use at least 8 characters.";
    else if (password.length > 128) nextErrors.password = "Use at most 128 characters.";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setBusy(true);
    try {
      await register({
        email: cleanEmail,
        password,
        displayName: displayName.trim(),
        role,
        ...(educationLevel ? { educationLevel } : {}),
      });
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "We couldn’t create your account. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  if (registrationClosed) {
    return (
      <AuthLayout>
        <div className="animate-rise card p-6 sm:p-7">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-soft text-amber">
            <GraduationCap size={21} aria-hidden="true" />
          </span>
          <h1 className="mt-4 font-display text-2xl font-semibold tracking-[-0.015em] text-ink sm:text-3xl">
            Registration is closed
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            This server doesn’t accept new self-service accounts right now. If you’re a student, ask your teacher or
            administrator to create an account for you.
          </p>
          <Link to="/login" state={location.state} className="btn btn-primary mt-6 w-full">
            Back to sign in
          </Link>
        </div>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <div className="animate-rise">
        <p className="eyebrow">Get started</p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-[-0.02em] text-ink sm:text-4xl">
          Create your account
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          Ask better questions, upload your notes, and keep every cited answer in one place.
        </p>

        <form onSubmit={(event) => void handleSubmit(event)} noValidate className="mt-7 space-y-4">
          {formError ? (
            <p role="alert" className="rounded-xl border border-danger/30 bg-danger-soft/60 px-3.5 py-2.5 text-sm leading-relaxed text-ink-soft">
              {formError}
            </p>
          ) : null}

          <div>
            <label htmlFor={`${uid}-name`} className="label">
              Full name
            </label>
            <input
              id={`${uid}-name`}
              name="displayName"
              type="text"
              className="field"
              value={displayName}
              onChange={(event) => {
                setDisplayName(event.target.value);
                setErrors((current) => ({ ...current, displayName: undefined }));
              }}
              placeholder="e.g. Ada Lovelace"
              autoComplete="name"
              maxLength={80}
              required
              disabled={busy}
              aria-invalid={errors.displayName ? true : undefined}
              aria-describedby={errors.displayName ? `${uid}-name-error` : undefined}
            />
            {errors.displayName ? (
              <p id={`${uid}-name-error`} role="alert" className="field-error">
                {errors.displayName}
              </p>
            ) : null}
          </div>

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
              maxLength={254}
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
                placeholder="At least 8 characters"
                autoComplete="new-password"
                maxLength={128}
                required
                disabled={busy}
                aria-invalid={errors.password ? true : undefined}
                aria-describedby={`${uid}-password-hint${errors.password ? ` ${uid}-password-error` : ""}`}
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
            <p id={`${uid}-password-hint`} className="hint">
              Use at least 8 characters. A passphrase works well.
            </p>
            {errors.password ? (
              <p id={`${uid}-password-error`} role="alert" className="field-error">
                {errors.password}
              </p>
            ) : null}
          </div>

          <fieldset>
            <legend className="label">I’m joining as</legend>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  { value: "student", label: "Student", hint: "Ask questions and study" },
                  { value: "teacher", label: "Teacher", hint: "Create courses and share materials" },
                ] as const
              ).map((option) => (
                <label
                  key={option.value}
                  className={`relative flex cursor-pointer flex-col rounded-xl border px-3.5 py-2.5 transition-[border-color,background-color,box-shadow] duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus ${
                    role === option.value
                      ? "border-teal bg-teal-soft/60 shadow-card"
                      : "border-line-strong bg-surface hover:bg-surface-2"
                  }`}
                >
                  <input
                    type="radio"
                    name="role"
                    value={option.value}
                    checked={role === option.value}
                    onChange={() => setRole(option.value)}
                    disabled={busy}
                    className="sr-only"
                  />
                  <span className="text-sm font-semibold text-ink">{option.label}</span>
                  <span className="mt-0.5 text-xs leading-snug text-muted">{option.hint}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div>
            <label htmlFor={`${uid}-education`} className="label">
              Education level <span className="font-normal text-muted">(optional)</span>
            </label>
            <select
              id={`${uid}-education`}
              name="educationLevel"
              className="field"
              value={educationLevel}
              onChange={(event) => setEducationLevel(event.target.value as EducationLevel | "")}
              disabled={busy}
            >
              <option value="">Prefer not to say</option>
              {EDUCATION_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>

          <button type="submit" className="btn btn-primary w-full" disabled={busy}>
            {busy ? (
              <Loader2 size={17} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <UserPlus size={17} aria-hidden="true" />
            )}
            {busy ? "Creating account…" : "Create account"}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-muted">
          Already have an account?{" "}
          <Link
            to="/login"
            state={location.state}
            className="font-semibold text-teal underline decoration-teal/40 underline-offset-4 transition-colors duration-150 hover:decoration-teal"
          >
            Sign in
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
}
