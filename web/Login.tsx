import { useState, type FormEvent } from "react";
import { api, message, type Person } from "./api.ts";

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
        <div className="wordmark">glis</div>
        <p className="login-lede">Acervo jurídico com pesquisa que cita a fonte.</p>
        <label className="k-field">
          <span className="k-label">E-mail</span>
          <span className="k-input">
            <input type="email" autoComplete="username" autoFocus required value={email} onChange={(e) => setEmail(e.target.value)} />
          </span>
        </label>
        <label className="k-field">
          <span className="k-label">Senha</span>
          <span className="k-input">
            <input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </span>
        </label>
        {error && <p className="k-error">{error}</p>}
        <button className="k-pill k-pill-ink login-submit" disabled={busy}>
          {busy ? "Entrando…" : "Entrar"}
        </button>
      </form>
    </div>
  );
}
