import { useState, type FormEvent, type ReactNode } from "react";
import { Link, Navigate, useLocation, useNavigate } from "react-router-dom";
import { signIn } from "../../store/api/pilot-auth";
import { showToast } from "../toast/toastStore";
import { LogoMark } from "../icons";
import styles from "./AuthPage.module.css";

type Icon = "mail" | "person" | "lock" | "office" | "eye" | "hidden" | "invite";
const paths: Record<Icon, ReactNode> = {
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>,
  person: <><circle cx="12" cy="7" r="4" /><path d="M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2" /></>,
  lock: <><rect x="5" y="10" width="14" height="11" rx="2" /><path d="M8 10V7a4 4 0 0 1 8 0v3" /></>,
  office: <><rect x="5" y="3" width="14" height="18" rx="1" /><path d="M9 7h1m4 0h1m-6 4h1m4 0h1m-6 10v-6h6v6" /></>,
  eye: <><path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12Z" /><circle cx="12" cy="12" r="2.5" /></>,
  hidden: <><path d="M2 12s4-6 10-6 10 6 10 6a17 17 0 0 1-3 3m-3 2c-1.2.6-2.5 1-4 1-6 0-10-6-10-6M3 3l18 18" /></>,
  invite: <><circle cx="8" cy="15" r="4" /><path d="m11 12 9-9m-4 4 3 3m-5-1 3 3" /></>,
};

function FieldIcon({ icon }: { icon: Icon }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[icon]}</svg>;
}

const invitePattern = /^[A-Za-z0-9_-]{43}$/;
const formatEmail = (value: string) => value.trim().toLowerCase();
export const formatProfileText = (value: string) => value.trim().replace(/\s+/g, " ");

function getInvite(value: string) {
  const input = value.trim();
  if (invitePattern.test(input)) return input;
  try {
    const url = new URL(input);
    const token = new URLSearchParams(url.hash.slice(1)).get("invite") ?? "";
    return invitePattern.test(token) ? token : "";
  } catch {
    return "";
  }
}

type FieldName = "email" | "name" | "password" | "confirmation" | "organization" | "invite";
type Issues = Partial<Record<FieldName, string>>;

function Field({ name, label, icon, placeholder, type = "text", autoComplete, maxLength, error, format }: {
  name: FieldName;
  label: string;
  icon: Icon;
  placeholder: string;
  type?: "email" | "password" | "text";
  autoComplete?: string;
  maxLength: number;
  error?: string;
  format?: (value: string) => string;
}) {
  const [visible, setVisible] = useState(false);
  const passwordLabel = name === "confirmation" ? "повтор пароля" : "пароль";
  return (
    <div className={styles.field}>
      <label htmlFor={name}>{label}</label>
      <div className={styles.input}>
        <FieldIcon icon={icon} />
        <input id={name} name={name} type={visible ? "text" : type} maxLength={maxLength}
          placeholder={placeholder} autoComplete={autoComplete} inputMode={type === "email" ? "email" : undefined}
          autoCapitalize={type === "email" || name === "invite" ? "none" : undefined}
          spellCheck={type === "email" || type === "password" || name === "invite" ? false : undefined}
          required={name !== "organization"} aria-invalid={Boolean(error)} aria-describedby={error ? `${name}-error` : undefined}
          onBlur={format ? (event) => { event.currentTarget.value = format(event.currentTarget.value); } : undefined} />
        {type === "password" && (
          <button type="button" aria-label={`${visible ? "Скрыть" : "Показать"} ${passwordLabel}`}
            aria-pressed={visible} onClick={() => setVisible((previous) => !previous)}>
            <FieldIcon icon={visible ? "hidden" : "eye"} />
          </button>
        )}
      </div>
      {error && <span id={`${name}-error`} className={styles.fieldError}>{error}</span>}
    </div>
  );
}

export function AuthPage() {
  const { pathname, hash, search } = useLocation();
  const navigate = useNavigate();
  const page = pathname === "/login" ? "login" : pathname === "/register" ? "register" : "welcome";
  const register = page === "register";
  const invite = getInvite(new URLSearchParams(hash.slice(1)).get("invite") ?? "");
  const destination = new URLSearchParams(search).get("next") === "library" ? "/library" : "/";
  const [issues, setIssues] = useState<Issues>({});
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  if (page === "welcome" && invitePattern.test(invite)) return <Navigate to={{ pathname: "/register", hash, search }} replace />;
  const linkTo = (target: string) => ({ pathname: target, hash, search: search || (pathname === "/library" ? "?next=library" : "") });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    const value = (name: FieldName) => String(fields.get(name) ?? "");
    const email = formatEmail(value("email"));
    const name = formatProfileText(value("name"));
    const organization = formatProfileText(value("organization"));
    const password = value("password");
    const token = invite || getInvite(value("invite"));
    const next: Issues = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) next.email = "Введите email в формате name@example.ru.";
    if (register && !name) next.name = "Введите имя.";
    if (!password) next.password = "Введите пароль.";
    else if (register && password.length < 12) next.password = "Введите от 12 до 128 символов.";
    if (register && (!value("confirmation") || password !== value("confirmation"))) next.confirmation = "Повторите пароль из предыдущего поля.";
    if (register && !invitePattern.test(token)) next.invite = "Вставьте ссылку или код приглашения.";
    setIssues(next);
    setStatus("");
    const firstError = Object.keys(next)[0];
    if (firstError) {
      (form.elements.namedItem(firstError) as HTMLElement | null)?.focus();
      return;
    }
    setBusy(true);
    try {
      await signIn({ email, password, ...(register ? { name, organization, invite: token } : {}) });
      if (register) showToast("success", "Граф доступен в библиотеке");
      navigate({ pathname: register || invite ? "/library" : destination, hash: register ? "" : hash }, { replace: true });
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Не удалось выполнить запрос.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className={`${styles.page} ${page === "welcome" ? styles.welcome : ""}`}>
      <Link to={linkTo("/")} className={styles.brand}>
        <LogoMark size={page === "welcome" ? 140 : 78} />
        <span>Граф<br />производства</span>
      </Link>
      {page === "welcome" ? (
        <nav className={styles.choices} aria-label="Аккаунт">
          <Link className={styles.primary} to={linkTo("/login")}><FieldIcon icon="person" />Войти</Link>
          <Link className={styles.secondary} to={linkTo("/register")}><FieldIcon icon="person" />Регистрация</Link>
        </nav>
      ) : (
        <section className={register ? `${styles.card} ${styles.registration}` : styles.card} aria-labelledby="account-form-title">
          <h1 id="account-form-title">{register ? "Регистрация аккаунта" : "Вход в аккаунт"}</h1>
          <form onSubmit={submit} noValidate onChange={(event) => {
            const name = (event.target as HTMLInputElement).name as FieldName;
            if (issues[name]) setIssues((previous) => ({ ...previous, [name]: undefined }));
            if (status) setStatus("");
          }}>
            <Field name="email" label="Email" icon="mail" placeholder="Введите email" type="email"
              autoComplete="username" maxLength={254} error={issues.email} format={formatEmail} />
            {register && <Field name="name" label="Имя пользователя" icon="person" placeholder="Введите имя пользователя"
              autoComplete="name" maxLength={100} error={issues.name} format={formatProfileText} />}
            <Field name="password" label="Пароль" icon="lock" placeholder="Введите пароль" type="password"
              autoComplete={register ? "new-password" : "current-password"} maxLength={128} error={issues.password} />
            {register && <>
              <Field name="confirmation" label="Подтверждение пароля" icon="lock" placeholder="Повторите пароль" type="password"
                autoComplete="new-password" maxLength={128} error={issues.confirmation} />
              <Field name="organization" label="Организация" icon="office" placeholder="Введите название организации"
                autoComplete="organization" maxLength={160} error={issues.organization} format={formatProfileText} />
              {!invite && <Field name="invite" label="Приглашение" icon="invite" placeholder="Вставьте ссылку или код" maxLength={512} error={issues.invite} />}
            </>}
            {status && <p className={styles.error} role="alert">{status}</p>}
            <button type="submit" className={styles.primary} disabled={busy}>
              <FieldIcon icon="person" />{busy ? "Подождите…" : register ? "Зарегистрироваться" : "Войти"}
            </button>
          </form>
          <p className={styles.switch}>{register ? "Уже есть аккаунт?" : "Нет аккаунта?"}{" "}
            <Link to={linkTo(register ? "/login" : "/register")}>{register ? "Войти" : "Регистрация"}</Link>
          </p>
        </section>
      )}
    </main>
  );
}
