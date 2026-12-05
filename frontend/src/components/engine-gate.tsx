"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Cpu, Loader2, Trash2, Zap } from "lucide-react";
import { toast } from "sonner";

import { LanguageSelect } from "@/components/language-select";
import { Logo } from "@/components/logo";
import { getDict, useI18n } from "@/i18n";
import { ACCENT, checkHealth } from "@/lib/api";
import {
  formatBytes,
  getEngineInfo,
  getEngineManifest,
  installEngine,
  onEngineProgress,
  removeEngine,
  selectEngine,
  startEngine,
  type EngineInfo,
  type EngineManifest,
  type EngineProgress,
  type EngineVariant,
  type InstalledEngine,
} from "@/lib/engine";
import { mono } from "@/lib/fonts";
import { isDesktopApp } from "@/lib/save";

// ---------------------------------------------------------------------------
// Contexto: permite a la app mostrar el motor actual y pedir cambiarlo
// ---------------------------------------------------------------------------

type EngineContextValue = {
  desktop: boolean;
  variant: EngineVariant | null;
  openSetup: () => void;
};

const EngineContext = createContext<EngineContextValue>({
  desktop: false,
  variant: null,
  openSetup: () => {},
});

export const useEngine = () => useContext(EngineContext);

// ---------------------------------------------------------------------------

type SetupReason = "first" | "update" | "switch";

type Phase =
  | { kind: "checking" }
  | { kind: "starting"; variant: EngineVariant | null }
  | { kind: "setup"; reason: SetupReason }
  | { kind: "installing"; variant: EngineVariant }
  | { kind: "error"; message: string; logPath?: string }
  | { kind: "ready" };

const START_TIMEOUT_MS = 180_000;

async function isHealthy(): Promise<boolean> {
  try {
    await checkHealth();
    return true;
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function EngineGate({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<Phase>({ kind: "checking" });
  const [desktop, setDesktop] = useState(false);
  const [info, setInfo] = useState<EngineInfo | null>(null);
  const bootedRef = useRef(false);

  const refreshInfo = useCallback(async () => {
    const next = await getEngineInfo();
    setInfo(next);
    return next;
  }, []);

  /** Enciende el motor elegido y espera a que responda. */
  const startAndWait = useCallback(
    async (v: EngineVariant | null) => {
      setPhase({ kind: "starting", variant: v });
      try {
        await startEngine();
      } catch (err) {
        setPhase({ kind: "error", message: (err as Error).message });
        return;
      }
      const deadline = Date.now() + START_TIMEOUT_MS;
      let checks = 0;
      while (Date.now() < deadline) {
        if (await isHealthy()) {
          await refreshInfo().catch(() => null);
          setPhase({ kind: "ready" });
          return;
        }
        // Cada tanto, comprobar que el motor no se haya cerrado por un error
        if (++checks % 3 === 0) {
          const current = await getEngineInfo().catch(() => null);
          if (current && !current.running) {
            setPhase({ kind: "error", message: getDict().engineClosed, logPath: current.logPath });
            return;
          }
        }
        await sleep(1000);
      }
      const current = await getEngineInfo().catch(() => null);
      setPhase({ kind: "error", message: getDict().engineTimeout, logPath: current?.logPath });
    },
    [refreshInfo],
  );

  /** Decide qué mostrar al abrir la app. */
  const boot = useCallback(async () => {
    setPhase({ kind: "checking" });
    const inDesktop = isDesktopApp();
    setDesktop(inDesktop);

    // Ya hay un motor respondiendo (en desarrollo: el backend con python main.py)
    if (await isHealthy()) {
      if (inDesktop) await refreshInfo().catch(() => null);
      setPhase({ kind: "ready" });
      return;
    }

    // En el navegador no hay motor que gestionar: la página muestra su propio aviso
    if (!inDesktop) {
      setPhase({ kind: "ready" });
      return;
    }

    try {
      const current = await refreshInfo();
      if (!current.installed) {
        setPhase({ kind: "setup", reason: "first" });
      } else if (current.installed.version !== current.expectedVersion) {
        setPhase({ kind: "setup", reason: "update" });
      } else {
        await startAndWait(current.installed.variant);
      }
    } catch (err) {
      setPhase({ kind: "error", message: (err as Error).message });
    }
  }, [refreshInfo, startAndWait]);

  useEffect(() => {
    if (bootedRef.current) return;
    bootedRef.current = true;
    boot();
  }, [boot]);

  const install = async (v: EngineVariant) => {
    setPhase({ kind: "installing", variant: v });
    try {
      await installEngine(v);
      await startAndWait(v);
    } catch (err) {
      setPhase({ kind: "error", message: (err as Error).message });
    }
  };

  const select = async (v: EngineVariant) => {
    try {
      await selectEngine(v);
      await startAndWait(v);
    } catch (err) {
      setPhase({ kind: "error", message: (err as Error).message });
    }
  };

  const remove = async (v: EngineVariant) => {
    try {
      await removeEngine(v);
      await refreshInfo();
      toast.success(t.engineRemoved(v.toUpperCase()));
    } catch (err) {
      toast.error(t.engineRemoveFailed, { description: (err as Error).message });
    }
  };

  const openSetup = () => {
    refreshInfo()
      .catch(() => null)
      .finally(() => setPhase({ kind: "setup", reason: "switch" }));
  };

  const ctx: EngineContextValue = {
    desktop,
    variant: info?.installed?.variant ?? null,
    openSetup,
  };

  if (phase.kind === "ready") {
    return <EngineContext.Provider value={ctx}>{children}</EngineContext.Provider>;
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col gap-8 px-4 py-8 sm:px-6">
      <header className="flex items-center justify-between gap-3">
        <Logo />
        <LanguageSelect />
      </header>
      <div className="flex flex-1 flex-col justify-center pb-16">
        {phase.kind === "checking" && <Status text={t.opening} />}
        {phase.kind === "starting" && (
          <Status
            text={t.startingEngine(phase.variant ? phase.variant.toUpperCase() : "")}
            hint={t.startingHint}
          />
        )}
        {phase.kind === "setup" && (
          <EngineSetup
            reason={phase.reason}
            info={info}
            onInstall={install}
            onSelect={select}
            onRemove={remove}
            onCancel={phase.reason === "switch" ? () => setPhase({ kind: "ready" }) : undefined}
          />
        )}
        {phase.kind === "installing" && <Installing variant={phase.variant} />}
        {phase.kind === "error" && (
          <section className="space-y-5 rounded-2xl border border-red-500/30 bg-red-500/5 p-8">
            <div className="flex items-center gap-3 text-red-300">
              <AlertTriangle className="size-5 shrink-0" />
              <p className="font-medium">{phase.message}</p>
            </div>
            {phase.logPath && (
              <p className="text-sm text-zinc-400">
                {t.errorDetails}{" "}
                <code className={`${mono.className} break-all text-xs text-zinc-300`}>{phase.logPath}</code>
              </p>
            )}
            <div className="flex flex-wrap gap-3">
              <button
                onClick={boot}
                className="rounded-xl px-5 py-2.5 text-sm font-semibold text-black"
                style={{ backgroundColor: ACCENT }}
              >
                {t.retry}
              </button>
              <button
                onClick={() => {
                  refreshInfo()
                    .catch(() => null)
                    .finally(() => setPhase({ kind: "setup", reason: "first" }));
                }}
                className="rounded-xl border border-white/15 px-5 py-2.5 text-sm hover:bg-white/5"
              >
                {t.chooseOtherEngine}
              </button>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------

function Status({ text, hint }: { text: string; hint?: string }) {
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <Loader2 className="size-8 animate-spin" style={{ color: ACCENT }} />
      <p className="text-lg font-medium">{text}</p>
      {hint && <p className="max-w-sm text-sm text-zinc-500">{hint}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------

/** Estado de cada motor en la pantalla de selección */
type CardStatus = "current" | "installed" | "outdated" | "missing";

function EngineSetup({
  reason,
  info,
  onInstall,
  onSelect,
  onRemove,
  onCancel,
}: {
  reason: SetupReason;
  info: EngineInfo | null;
  onInstall: (v: EngineVariant) => void;
  onSelect: (v: EngineVariant) => void;
  onRemove: (v: EngineVariant) => Promise<void>;
  onCancel?: () => void;
}) {
  const { t } = useI18n();
  const [manifest, setManifest] = useState<EngineManifest | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<EngineVariant | null>(null);
  const [removing, setRemoving] = useState<EngineVariant | null>(null);

  const gpuName = info?.gpu ?? null;
  const hasNvidia = Boolean(gpuName);
  const recommended: EngineVariant = hasNvidia ? "gpu" : "cpu";
  const current = reason === "switch" ? (info?.installed?.variant ?? null) : null;
  const available: InstalledEngine[] = info?.available ?? [];

  const statusOf = (v: EngineVariant): CardStatus => {
    const inst = available.find((e) => e.variant === v);
    if (!inst) return "missing";
    if (inst.version !== info?.expectedVersion) return "outdated";
    if (current === v) return "current";
    return "installed";
  };

  // Al cambiar de motor, preseleccionar el otro; si no, el recomendado
  const [choice, setChoice] = useState<EngineVariant>(() => {
    if (current) {
      const other: EngineVariant = current === "gpu" ? "cpu" : "gpu";
      return other === "gpu" && !hasNvidia ? current : other;
    }
    return recommended;
  });

  const load = useCallback(() => {
    setError(null);
    getEngineManifest()
      .then(setManifest)
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(load, [load]);

  const title =
    reason === "update"
      ? t.setupUpdate
      : reason === "switch"
        ? t.setupSwitch
        : t.setupFirst;

  const options: { value: EngineVariant; icon: React.ReactNode; name: string; desc: string; disabled?: string }[] = [
    {
      value: "gpu",
      icon: <Zap className="size-4" />,
      name: t.gpuName,
      desc: hasNvidia
        ? t.gpuDesc(gpuName ?? "GPU")
        : t.gpuNeedsNvidia,
      disabled: hasNvidia ? undefined : t.gpuNotFound,
    },
    {
      value: "cpu",
      icon: <Cpu className="size-4" />,
      name: t.cpuName,
      desc: t.cpuDesc,
    },
  ];

  const choiceStatus = statusOf(choice);
  const choiceEntry = manifest?.engines[choice];
  const action =
    choiceStatus === "current"
      ? { label: t.alreadyUsing, disabled: true, run: () => {} }
      : choiceStatus === "installed"
        ? { label: t.useEngine(choice.toUpperCase()), disabled: false, run: () => onSelect(choice) }
        : {
            label: choiceStatus === "outdated" ? t.updateEngine : t.downloadInstall,
            disabled: !choiceEntry,
            run: () => onInstall(choice),
          };

  return (
    <section className="space-y-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
        <p className="mt-3 max-w-xl text-zinc-400">
          {reason === "switch"
            ? t.setupSwitchText
            : t.setupFirstText}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label={t.setupSwitch}>
        {options.map((opt) => {
          const status = statusOf(opt.value);
          const entry = manifest?.engines[opt.value];
          const selectable = !opt.disabled || status !== "missing";
          const active = choice === opt.value && selectable;
          const pick = () => selectable && setChoice(opt.value);

          let meta: React.ReactNode;
          if (opt.disabled && status === "missing") meta = opt.disabled;
          else if (status === "current" || status === "installed")
            meta = entry ? t.installedSize(formatBytes(entry.unpacked_size)) : t.installedReady;
          else if (entry)
            meta = t.downloadSize(formatBytes(entry.size), formatBytes(entry.size + entry.unpacked_size));
          else meta = error ? t.sizeOffline : t.sizeLoading;

          return (
            <div
              key={opt.value}
              role="radio"
              aria-checked={active}
              aria-disabled={!selectable}
              tabIndex={selectable ? 0 : -1}
              onClick={pick}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  pick();
                }
              }}
              className={`flex flex-col gap-2 rounded-xl border p-5 text-left transition-colors ${
                !selectable
                  ? "cursor-not-allowed border-white/10 opacity-40"
                  : active
                    ? "cursor-pointer border-[#E8FF59] bg-[#E8FF59]/5"
                    : "cursor-pointer border-white/10 hover:border-white/25"
              }`}
            >
              <div className="flex items-center gap-2">
                {opt.icon}
                <span className="font-medium">{opt.name}</span>
                <span className="ml-auto">
                  <CardBadge status={status} recommended={opt.value === recommended} />
                </span>
              </div>
              <p className="text-sm text-zinc-400">{opt.desc}</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className={`${mono.className} text-xs text-zinc-500`}>{meta}</p>

                {/* Eliminar: solo motores instalados que no estén en uso */}
                {(status === "installed" || status === "outdated") && (
                  <div className="ml-auto flex items-center gap-2 text-xs" onClick={(e) => e.stopPropagation()}>
                    {removing === opt.value ? (
                      <span className="flex items-center gap-1 text-zinc-500">
                        <Loader2 className="size-3 animate-spin" /> {t.removing}
                      </span>
                    ) : confirmRemove === opt.value ? (
                      <>
                        <span className="text-zinc-400">{t.removeConfirm}</span>
                        <button
                          className="font-semibold text-red-400 hover:text-red-300"
                          onClick={async () => {
                            setRemoving(opt.value);
                            setConfirmRemove(null);
                            await onRemove(opt.value);
                            setRemoving(null);
                          }}
                        >
                          {t.yes}
                        </button>
                        <button className="text-zinc-400 hover:text-white" onClick={() => setConfirmRemove(null)}>
                          {t.no}
                        </button>
                      </>
                    ) : (
                      <button
                        className="flex items-center gap-1 text-zinc-500 hover:text-red-400"
                        onClick={() => setConfirmRemove(opt.value)}
                        title={t.freeSpace}
                      >
                        <Trash2 className="size-3" /> {t.remove}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {error && (choiceStatus === "missing" || choiceStatus === "outdated") && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm text-red-300">
          <AlertTriangle className="size-4 shrink-0" />
          <span className="flex-1">{error} {t.checkConnection}</span>
          <button onClick={load} className="rounded-lg border border-white/15 px-3 py-1.5 text-zinc-200 hover:bg-white/5">
            {t.retry}
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <button
          onClick={action.run}
          disabled={action.disabled}
          className="rounded-xl px-8 py-3.5 font-semibold text-black transition-opacity disabled:cursor-not-allowed disabled:opacity-30"
          style={{ backgroundColor: ACCENT }}
        >
          {action.label}
        </button>
        {onCancel && (
          <button onClick={onCancel} className="rounded-xl border border-white/15 px-6 py-3.5 hover:bg-white/5">
            {t.back}
          </button>
        )}
      </div>
    </section>
  );
}

function CardBadge({ status, recommended }: { status: CardStatus; recommended: boolean }) {
  const { t } = useI18n();
  const base = `${mono.className} rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider`;
  if (status === "current")
    return (
      <span className={`${base} flex items-center gap-1 text-black`} style={{ backgroundColor: ACCENT }}>
        <Check className="size-3" /> {t.badgeInUse}
      </span>
    );
  if (status === "installed") return <span className={`${base} border border-white/20 text-zinc-300`}>{t.badgeInstalled}</span>;
  if (status === "outdated") return <span className={`${base} border border-amber-400/50 text-amber-300`}>{t.badgeOutdated}</span>;
  if (recommended)
    return (
      <span className={`${base} text-black`} style={{ backgroundColor: ACCENT }}>
        {t.badgeRecommended}
      </span>
    );
  return null;
}

// ---------------------------------------------------------------------------

function Installing({ variant }: { variant: EngineVariant }) {
  const { t } = useI18n();
  const [progress, setProgress] = useState<EngineProgress | null>(null);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    onEngineProgress(setProgress).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  let percent = 0;
  let label = t.preparing;
  let detail = "";
  if (progress?.stage === "downloading") {
    percent = progress.total ? (progress.downloaded / progress.total) * 100 : 0;
    label = progress.parts > 1 ? t.downloadingPart(progress.part, progress.parts) : t.downloading;
    detail = t.bytesOf(formatBytes(progress.downloaded), formatBytes(progress.total));
  } else if (progress?.stage === "verifying") {
    percent = 100;
    label = t.verifying;
  } else if (progress?.stage === "extracting") {
    percent = progress.total ? (progress.done / progress.total) * 100 : 0;
    label = t.installing;
  } else if (progress?.stage === "finishing") {
    percent = 100;
    label = t.finishing;
  }

  return (
    <section className="rounded-2xl border border-white/10 bg-[#111113] p-8">
      <p className={`${mono.className} text-[11px] uppercase tracking-wider text-zinc-500`}>
        {t.engineLabel(variant.toUpperCase())}
      </p>
      <p className={`${mono.className} mt-2 text-6xl font-semibold tabular-nums`}>
        {Math.floor(percent)}
        <span className="text-zinc-600">%</span>
      </p>
      <div className="mt-6 h-1 overflow-hidden rounded-full bg-white/10">
        <div className="h-full transition-[width] duration-300" style={{ width: `${percent}%`, backgroundColor: ACCENT }} />
      </div>
      <div className="mt-3 flex flex-wrap justify-between gap-2 text-sm">
        <span className="text-zinc-300">{label}</span>
        {detail && <span className={`${mono.className} text-zinc-500`}>{detail}</span>}
      </div>
      <p className="mt-6 text-sm text-zinc-500">
        {t.installingHint}
      </p>
    </section>
  );
}
