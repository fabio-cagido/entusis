"use client";

import { useEffect, useState } from "react";
import { getSupabase } from "@/lib/supabase/client";
import { Lock, Mail, Sparkles, UserPlus, LogIn } from "lucide-react";
import AyoliaLogo from "./AyoliaLogo";

export default function LoginScreen() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"password" | "magic">("password");
  const [isSignUp, setIsSignUp] = useState(false);
  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const sb = getSupabase()!;

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const authError = params.get("auth_error") || params.get("error_description");
    if (authError) {
      setError(`Falha na autenticação com Google: ${authError}`);
    }
  }, []);

  const handleGoogle = async () => {
    setError(null);
    const { error } = await sb.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        scopes: "https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly",
        queryParams: {
          access_type: "offline",
          prompt: "consent",
        },
      },
    });
    if (error) setError(error.message);
  };

  const handlePasswordAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);

    try {
      if (isSignUp) {
        const { data, error } = await sb.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
        });
        if (error) throw error;
        if (data.session) {
          // Logged in immediately
        } else {
          setInfo("Conta criada com sucesso! Se a confirmação de e-mail estiver ativa no Supabase, verifique sua caixa de entrada.");
        }
      } else {
        const { error } = await sb.auth.signInWithPassword({
          email,
          password,
        });
        if (error) throw error;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes("Invalid login credentials")) {
        setError("E-mail ou senha incorretos. Se ainda não tem senha, crie sua conta ou use o Link Mágico.");
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleMagicLink = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setLoading(true);

    try {
      const { error } = await sb.auth.signInWithOtp({
        email,
        options: { emailRedirectTo: `${window.location.origin}/auth/callback` },
      });
      if (error) throw error;
      setInfo(`Enviamos um link mágico de acesso para ${email}. Clique nele para entrar.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login">
      <svg
        className="login-universe-svg"
        viewBox="0 0 1440 900"
        fill="none"
        preserveAspectRatio="xMidYMid slice"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        {/* Órbitas minimalistas */}
        <ellipse
          cx="720"
          cy="450"
          rx="520"
          ry="210"
          transform="rotate(-16 720 450)"
          stroke="#818cf8"
          strokeWidth="1"
          strokeOpacity="0.28"
        />
        <ellipse
          cx="720"
          cy="450"
          rx="360"
          ry="140"
          transform="rotate(-16 720 450)"
          stroke="#a78bfa"
          strokeWidth="0.9"
          strokeDasharray="4 6"
          strokeOpacity="0.24"
        />
        <ellipse
          cx="720"
          cy="450"
          rx="680"
          ry="290"
          transform="rotate(11 720 450)"
          stroke="#6366f1"
          strokeWidth="0.8"
          strokeOpacity="0.16"
        />

        {/* Constelação esquerda */}
        <path
          d="M140 220 L255 168 L330 250 L215 335 Z"
          stroke="#a78bfa"
          strokeWidth="0.9"
          strokeOpacity="0.32"
        />
        <path
          d="M255 168 L395 125"
          stroke="#fbbf24"
          strokeWidth="0.8"
          strokeDasharray="3 4"
          strokeOpacity="0.3"
        />
        <circle cx="140" cy="220" r="2.5" fill="#818cf8" fillOpacity="0.7" />
        <circle cx="255" cy="168" r="3.2" fill="#a78bfa" fillOpacity="0.85" />
        <circle cx="255" cy="168" r="8" stroke="#a78bfa" strokeWidth="0.8" strokeOpacity="0.28" />
        <circle cx="330" cy="250" r="2.2" fill="#818cf8" fillOpacity="0.65" />
        <circle cx="215" cy="335" r="2" fill="#818cf8" fillOpacity="0.55" />
        <circle cx="395" cy="125" r="2.4" fill="#fbbf24" fillOpacity="0.65" />

        {/* Constelação direita */}
        <path
          d="M1070 670 L1185 590 L1290 640 L1235 760 L1120 745"
          stroke="#818cf8"
          strokeWidth="0.9"
          strokeOpacity="0.32"
        />
        <path
          d="M1185 590 L1245 480"
          stroke="#a78bfa"
          strokeWidth="0.8"
          strokeDasharray="3 4"
          strokeOpacity="0.28"
        />
        <circle cx="1070" cy="670" r="2.2" fill="#818cf8" fillOpacity="0.6" />
        <circle cx="1185" cy="590" r="3.2" fill="#a78bfa" fillOpacity="0.85" />
        <circle cx="1185" cy="590" r="9" stroke="#818cf8" strokeWidth="0.8" strokeOpacity="0.28" />
        <circle cx="1290" cy="640" r="2.6" fill="#fbbf24" fillOpacity="0.65" />
        <circle cx="1235" cy="760" r="2" fill="#818cf8" fillOpacity="0.55" />
        <circle cx="1120" cy="745" r="1.8" fill="#a78bfa" fillOpacity="0.5" />
        <circle cx="1245" cy="480" r="2" fill="#a78bfa" fillOpacity="0.55" />

        {/* Estrelas sutis */}
        <circle cx="480" cy="740" r="1.5" fill="#cbd5e1" fillOpacity="0.45" />
        <circle cx="960" cy="170" r="1.6" fill="#fbbf24" fillOpacity="0.5" />
        <circle cx="1160" cy="240" r="1.3" fill="#cbd5e1" fillOpacity="0.4" />
        <circle cx="290" cy="640" r="1.4" fill="#cbd5e1" fillOpacity="0.4" />
      </svg>

      <div className="login-card glass">
        <div className="login-logo-wrap">
          <div className="login-logo-glow" aria-hidden="true" />
          <AyoliaLogo
            size={84}
            isLoading={loading}
            className="brand-logo--lg"
          />
        </div>
        <h1>Ayolia</h1>
        <p className="muted">Páginas, mapas mentais e agenda em uma única base.</p>

        <button id="login-google" className="btn btn-primary btn-block" onClick={handleGoogle}>
          Entrar com Google
        </button>

        <div className="divider"><span>ou com e-mail</span></div>

        {mode === "password" ? (
          <form onSubmit={handlePasswordAuth} className="login-form">
            <div className="input-group">
              <input
                id="login-email"
                className="input"
                type="email"
                required
                placeholder="seu@email.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="input-group">
              <input
                id="login-password"
                className="input"
                type="password"
                required
                placeholder="Sua senha (mínimo 6 caracteres)"
                minLength={6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <button id="login-submit" className="btn btn-primary btn-block" type="submit" disabled={loading}>
              {loading ? "Aguarde…" : isSignUp ? (
                <><UserPlus size={15} /> Criar conta com senha</>
              ) : (
                <><LogIn size={15} /> Entrar com senha</>
              )}
            </button>

            <div className="login-actions">
              <button
                type="button"
                className="btn-link"
                onClick={() => {
                  setIsSignUp(!isSignUp);
                  setError(null);
                  setInfo(null);
                }}
              >
                {isSignUp ? "Já tem conta? Entrar com senha" : "Ainda não tem senha? Cadastrar aqui"}
              </button>

              <button
                type="button"
                className="btn-link muted"
                onClick={() => {
                  setMode("magic");
                  setError(null);
                  setInfo(null);
                }}
              >
                <Sparkles size={13} /> Prefiro receber link mágico por e-mail
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleMagicLink} className="login-form">
            <input
              id="login-email"
              className="input"
              type="email"
              required
              placeholder="seu@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <button id="login-magic" className="btn btn-block" type="submit" disabled={loading}>
              {loading ? "Enviando…" : "Receber link mágico"}
            </button>
            <div className="login-actions">
              <button
                type="button"
                className="btn-link"
                onClick={() => {
                  setMode("password");
                  setError(null);
                  setInfo(null);
                }}
              >
                <Lock size={13} /> Entrar usando senha
              </button>
            </div>
          </form>
        )}

        {info && <p className="info-text">{info}</p>}
        {error && <p className="error-text">{error}</p>}
      </div>
    </div>
  );
}
