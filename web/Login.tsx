import { useState, type FormEvent } from "react";
import { api, message, type Person } from "./api.ts";
import { Logo } from "./Logo.tsx";

export function Login({ onSignedIn }: { onSignedIn(me: { person: Person; org: { slug: string; name: string } }): void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onSignedIn(await api("/login", { body: { email, password } }));
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <Logo className="login-logo" />
        <label className="field">
          <span>E-mail</span>
          <span className="input">
            <input type="email" autoComplete="username" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} />
          </span>
        </label>
        <label className="field">
          <span>Senha</span>
          <span className="input">
            <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </span>
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn btn-primary" disabled={busy}>
          {busy ? "Entrando…" : "Entrar"}
        </button>
      </form>
    </div>
  );
}
