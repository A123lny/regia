"use client";

// Blocco AW: animazione di apertura Regìa /login.
// Sequenza (≈2s):
//  1) slideIn — il ciak entra da sinistra (translateX -70vw → 0), lieve
//     inclinazione, piccolo rimbalzo finale.
//  2) clap — l'asta si alza e si richiude di colpo (clap classico).
//  3) bump — il corpo del ciak sobbalza (-4px) al clap.
//  4) fadeUp — wordmark "Regìa" + sottotitolo + form compaiono dal basso.
//
// L'animazione parte solo alla PRIMA apertura della pagina nella sessione
// del browser (sessionStorage). Dopo un logout o un errore password la
// pagina appare già ferma.
// prefers-reduced-motion attivo → tutto fermo.

import { useEffect, useRef, useState, type ReactNode } from "react";

const SESSION_KEY = "regia.login.animated";

export function LoginAnimated({
  children,
  hasError,
}: {
  children: ReactNode;
  hasError: boolean;
}) {
  // SSR → anima di default (verrà spento in useEffect se già vista).
  // Errore password → forza "già vista" (apre ferma).
  const [animate, setAnimate] = useState<boolean | null>(null);
  const didInit = useRef(false);

  useEffect(() => {
    if (didInit.current) return;
    didInit.current = true;
    if (hasError) {
      setAnimate(false);
      return;
    }
    try {
      const seen = sessionStorage.getItem(SESSION_KEY);
      if (seen) {
        setAnimate(false);
      } else {
        sessionStorage.setItem(SESSION_KEY, "1");
        setAnimate(true);
      }
    } catch {
      // sessionStorage bloccato (SSR o ITP) → anima comunque.
      setAnimate(true);
    }
  }, [hasError]);

  // SSR / primo paint: evita flicker mostrando nulla animato prima di
  // sapere se animare. Usa classe only dopo mount.
  const cls = animate === true ? "rg-animate" : "rg-static";

  return (
    <>
      <style>{`
        @keyframes slideIn {
          from { transform: translateX(-70vw) rotate(-8deg); }
          70% { transform: translateX(14px) rotate(2deg); }
          to { transform: translateX(0) rotate(0); }
        }
        @keyframes clap {
          0%, 100% { transform: rotate(0); }
          30%, 55% { transform: rotate(-24deg); }
          62% { transform: rotate(2deg); }
        }
        @keyframes bump {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(4px); }
        }
        @keyframes fadeUp {
          from { opacity: 0; transform: translateY(14px); }
          to { opacity: 1; transform: translateY(0); }
        }
        .rg-animate .rg-clap { animation: slideIn 0.9s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
        .rg-animate .rg-stick {
          transform-box: fill-box;
          transform-origin: 4% 95%;
          animation: clap 0.7s ease-in-out 0.95s both;
        }
        .rg-animate .rg-body { animation: bump 0.18s ease-out 1.38s both; }
        .rg-animate .rg-word { animation: fadeUp 0.5s ease-out 1.6s both; opacity: 0; }
        .rg-animate .rg-sub { animation: fadeUp 0.5s ease-out 1.75s both; opacity: 0; }
        .rg-animate .rg-form { animation: fadeUp 0.5s ease-out 1.85s both; opacity: 0; }
        @media (prefers-reduced-motion: reduce) {
          .rg-animate .rg-clap,
          .rg-animate .rg-stick,
          .rg-animate .rg-body,
          .rg-animate .rg-word,
          .rg-animate .rg-sub,
          .rg-animate .rg-form {
            animation: none !important;
            opacity: 1 !important;
            transform: none !important;
          }
        }
      `}</style>

      <div className={`relative z-10 flex w-full flex-col items-center gap-6 ${cls}`}>
        {/* Ciak animato */}
        <svg
          className="rg-clap h-[150px] w-[150px]"
          viewBox="0 0 100 100"
          role="img"
          aria-label="Regìa"
        >
          <g className="rg-body">
            <rect x="4" y="22" width="92" height="74" rx="16" fill="#A84A2D" />
            <text
              x="50"
              y="82"
              textAnchor="middle"
              fontFamily="var(--font-bricolage), system-ui, sans-serif"
              fontWeight="800"
              fontSize="58"
              fill="#FAF7F2"
            >
              R
            </text>
          </g>
          <g className="rg-stick">
            <path d="M8 6 L92 0 L94 18 L10 24 Z" fill="#2C1810" />
            <path
              d="M24 4.9 L36 4 L30 22.8 L18 23.7 Z M48 3.1 L60 2.2 L54 21 L42 21.9 Z M72 1.4 L84 0.6 L78 19.3 L66 20.1 Z"
              fill="#FAF7F2"
            />
          </g>
        </svg>

        <div className="text-center">
          <h1
            className="rg-word text-5xl font-extrabold text-[#2C1810]"
            style={{ fontFamily: "var(--font-bricolage), system-ui, sans-serif" }}
          >
            Regìa
          </h1>
          <p className="rg-sub mx-auto mt-2 max-w-sm text-sm text-[#7A6857]">
            I social dei tuoi marchi, in un unico posto.
          </p>
        </div>

        {children}
      </div>
    </>
  );
}
