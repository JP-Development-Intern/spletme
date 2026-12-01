import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  CheckCircle2,
  ChevronDown,
  Clock3,
  Loader2,
  RotateCcw,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { PermissionsService } from "@/services/permissions";
import type {
  PermissionGrantKey,
  PermissionRequest,
  PermissionRequestStatus,
  PermissionResourceType,
} from "@/types/permissions.types";

interface RequestPermissionButtonProps {
  resourceType: PermissionResourceType;
  resourceId: string;
  grant?: PermissionGrantKey;
  label?: string;
  /** Si el permiso ya está concedido, muestra el estado aceptado. */
  granted?: boolean;
  /** Mensaje opcional enviado al owner junto con la solicitud. */
  message?: string;
  onToast?: (type: "success" | "error", msg: string) => void;
}

export interface RequestPermissionOption {
  grant: PermissionGrantKey;
  label: string;
  description?: string;
  granted?: boolean;
  message?: string;
}

interface RequestPermissionsMenuProps {
  resourceType: PermissionResourceType;
  resourceId: string;
  options: RequestPermissionOption[];
  buttonLabel?: string;
  onToast?: (type: "success" | "error", msg: string) => void;
}

const DEFAULT_MESSAGES: Partial<Record<PermissionGrantKey, string>> = {
  canEditSplits: "Solicito permiso para editar los splits de este recurso.",
  canInviteCollaborators: "Solicito permiso para invitar colaboradores a este recurso.",
  canManagePermissions: "Necesito gestionar permisos de colaboradores.",
};

function requestTimestamp(req: PermissionRequest): number {
  const raw = req.updatedAt || req.createdAt;
  if (!raw) return 0;
  const ts = new Date(raw).getTime();
  return Number.isNaN(ts) ? 0 : ts;
}

function findLatestMatchingRequest(
  requests: PermissionRequest[],
  resourceType: PermissionResourceType,
  resourceId: string,
  grant: PermissionGrantKey,
): PermissionRequest | undefined {
  const matches = requests.filter(
    (req) =>
      req.resourceType === resourceType &&
      req.resourceId === resourceId &&
      Array.isArray(req.requestedGrants) &&
      req.requestedGrants.includes(grant),
  );
  if (matches.length === 0) return undefined;

  const pending = matches.find((req) => req.status === "pending");
  if (pending) return pending;

  return [...matches].sort((a, b) => requestTimestamp(b) - requestTimestamp(a))[0];
}

/**
 * Botón para usuarios con rol `label` que refleja el estado de su solicitud:
 * sin solicitar, pendiente, aceptada o rechazada (con opción de reintentar).
 */
export function RequestPermissionButton({
  resourceType,
  resourceId,
  grant = "canEditSplits",
  label = "Solicitar permiso para editar",
  granted = false,
  message,
  onToast,
}: RequestPermissionButtonProps) {
  const [requestStatus, setRequestStatus] = useState<PermissionRequestStatus | null>(
    granted ? "approved" : null,
  );
  const [checking, setChecking] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(
    null,
  );

  useEffect(() => {
    if (granted) {
      setRequestStatus("approved");
      setChecking(false);
      return;
    }
    if (!resourceId) {
      setChecking(false);
      return;
    }
    let cancelled = false;
    setChecking(true);

    PermissionsService.getSentRequests()
      .then(({ requests }) => {
        if (cancelled) return;
        const latest = findLatestMatchingRequest(requests, resourceType, resourceId, grant);
        // Si `granted` es false, un "approved" histórico significa que fue revocado y puede volver a solicitarse.
        const nextStatus = latest?.status === "approved" && !granted ? null : (latest?.status ?? null);
        setRequestStatus(nextStatus);
      })
      .catch(() => {
        /* si falla la consulta previa, permitimos intentar solicitar */
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [resourceType, resourceId, grant, granted, refreshTick]);

  // Cuando el owner aprueba o rechaza, se vuelve a consultar el estado de la solicitud.
  useEffect(() => {
    const onUpdated = () => setRefreshTick((n) => n + 1);
    window.addEventListener("permissions-updated", onUpdated);
    return () => window.removeEventListener("permissions-updated", onUpdated);
  }, []);

  const handleRequest = async () => {
    if (!resourceId || requestStatus === "pending" || requestStatus === "approved" || submitting) {
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      await PermissionsService.createRequest({
        resourceType,
        resourceId,
        requestedGrants: [grant],
        message: message ?? DEFAULT_MESSAGES[grant] ?? "Solicito acceso a este permiso.",
      });
      setRequestStatus("pending");
      const msg = "Solicitud enviada al propietario.";
      if (onToast) onToast("success", msg);
      else setFeedback({ type: "success", text: msg });
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 409) {
        setRequestStatus("pending");
        const msg = "Ya existe una solicitud pendiente.";
        if (onToast) onToast("error", msg);
        else setFeedback({ type: "error", text: msg });
      } else {
        const msg =
          status === 401
            ? "No tienes rol de sello sobre este recurso."
            : "No se pudo enviar la solicitud.";
        if (onToast) onToast("error", msg);
        else setFeedback({ type: "error", text: msg });
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (requestStatus === "approved") {
    return (
      <span
        title="El propietario aceptó esta solicitud de permiso"
        className="inline-flex min-h-[44px] flex-shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-[#45D39A]/35 bg-[#45D39A]/[0.12] px-[18px] py-[11px] text-[12.5px] font-semibold text-[#6EE7B7] shadow-[0_6px_18px_-6px_rgba(69,211,154,0.28)] backdrop-blur-md"
      >
        <CheckCircle2 className="h-[15px] w-[15px] text-[#45D39A]" />
        Permiso aceptado
      </span>
    );
  }

  if (requestStatus === "pending") {
    return (
      <span
        title="Ya enviaste una solicitud pendiente al propietario"
        className="inline-flex min-h-[44px] flex-shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-[#FF8A3D]/35 bg-[#FF5C00]/[0.12] px-[18px] py-[11px] text-[12.5px] font-semibold text-[#FFB48A] shadow-[0_6px_18px_-6px_rgba(255,92,0,0.24)] backdrop-blur-md"
      >
        <Clock3 className="h-[15px] w-[15px] text-[#FF8A3D]" />
        <span>Solicitud pendiente</span>
        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#FF8A3D]" aria-hidden="true" />
      </span>
    );
  }

  if (requestStatus === "rejected") {
    return (
      <div className="flex flex-shrink-0 flex-col items-end gap-1">
        <button
          type="button"
          onClick={handleRequest}
          disabled={submitting || !resourceId}
          title="Tu solicitud anterior fue rechazada. Pulsa para volver a solicitar."
          className="group inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-full border border-[#E5484D]/35 bg-[#E5484D]/[0.12] px-[18px] py-[11px] text-[12.5px] font-semibold text-[#FF8F92] shadow-[0_6px_18px_-6px_rgba(229,72,77,0.24)] backdrop-blur-md transition-all enabled:cursor-pointer enabled:hover:border-[#E5484D]/55 enabled:hover:bg-[#E5484D]/[0.20] enabled:hover:text-[#FFB3B6] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E5484D]/60 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? (
            <Loader2 className="h-[15px] w-[15px] animate-spin text-[#FF8F92]" />
          ) : (
            <XCircle className="h-[15px] w-[15px] text-[#FF8F92]" />
          )}
          <span>{submitting ? "Enviando…" : "Rechazada"}</span>
          {!submitting && (
            <>
              <span className="text-white/25" aria-hidden="true">
                ·
              </span>
              <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-white/75 transition-colors group-hover:text-white">
                <RotateCcw className="h-3 w-3" />
                Reintentar
              </span>
            </>
          )}
        </button>
        {feedback && (
          <span
            className={`text-[11px] ${
              feedback.type === "error" ? "text-[#FF8F92]" : "text-[#45D39A]"
            }`}
          >
            {feedback.text}
          </span>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-shrink-0 flex-col items-end gap-1">
      <button
        type="button"
        onClick={handleRequest}
        disabled={submitting || !resourceId}
        className="glass-control inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-full border border-white/[0.12] px-[18px] py-[11px] text-[12.5px] font-semibold text-white/95 transition-all enabled:cursor-pointer enabled:hover:border-[#FF8A3D]/40 enabled:hover:bg-white/[0.14] enabled:hover:text-white enabled:hover:shadow-[0_6px_18px_-6px_rgba(255,92,0,0.24)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5C00]/70 disabled:cursor-not-allowed disabled:opacity-60"
      >
        {submitting ? (
          <Loader2 className="h-[15px] w-[15px] animate-spin text-[#FF8A3D]" />
        ) : (
          <ShieldCheck className="h-[15px] w-[15px] text-[#FF8A3D]" />
        )}
        {submitting ? "Enviando…" : label}
      </button>
      {feedback && (
        <span
          className={`text-[11px] ${
            feedback.type === "error" ? "text-[#FF8F92]" : "text-[#45D39A]"
          }`}
        >
          {feedback.text}
        </span>
      )}
    </div>
  );
}

export { RequestPermissionButton as RequestEditSplitButton };

/**
 * Un solo botón "Solicitar" que despliega las opciones de permisos disponibles
 * con su estado actual (sin solicitar, pendiente, aceptado o rechazado).
 */
export function RequestPermissionsMenu({
  resourceType,
  resourceId,
  options,
  buttonLabel = "Solicitar",
  onToast,
}: RequestPermissionsMenuProps) {
  const [open, setOpen] = useState(false);
  const [requests, setRequests] = useState<PermissionRequest[]>([]);
  const [checking, setChecking] = useState(true);
  const [submittingGrant, setSubmittingGrant] = useState<PermissionGrantKey | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(
    null,
  );
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const updateMenuPosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = Math.min(330, window.innerWidth - 24);
    const left = Math.max(12, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 12));
    setMenuPos({
      top: rect.bottom + 10,
      left,
      width: menuWidth,
    });
  }, []);

  useEffect(() => {
    if (!resourceId) {
      setChecking(false);
      return;
    }
    let cancelled = false;
    setChecking(true);

    PermissionsService.getSentRequests()
      .then(({ requests: list }) => {
        if (!cancelled) setRequests(list);
      })
      .catch(() => {
        /* si falla la consulta previa, permitimos intentar solicitar */
      })
      .finally(() => {
        if (!cancelled) setChecking(false);
      });

    return () => {
      cancelled = true;
    };
  }, [resourceType, resourceId, refreshTick]);

  useEffect(() => {
    const onUpdated = () => setRefreshTick((n) => n + 1);
    window.addEventListener("permissions-updated", onUpdated);
    return () => window.removeEventListener("permissions-updated", onUpdated);
  }, []);

  useLayoutEffect(() => {
    if (!open) {
      setMenuPos(null);
      return;
    }
    updateMenuPosition();
    window.addEventListener("resize", updateMenuPosition);
    window.addEventListener("scroll", updateMenuPosition, true);
    return () => {
      window.removeEventListener("resize", updateMenuPosition);
      window.removeEventListener("scroll", updateMenuPosition, true);
    };
  }, [open, updateMenuPosition]);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      const insideTrigger = containerRef.current?.contains(target);
      const insideMenu = menuRef.current?.contains(target);
      if (!insideTrigger && !insideMenu) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const statusFor = (opt: RequestPermissionOption): PermissionRequestStatus | null => {
    if (opt.granted) return "approved";
    const latest = findLatestMatchingRequest(requests, resourceType, resourceId, opt.grant);
    // Si ya no tiene el permiso (`granted === false`), una aprobación anterior fue revocada.
    if (latest?.status === "approved" && opt.granted === false) return null;
    return latest?.status ?? null;
  };

  const pendingCount = options.filter((opt) => statusFor(opt) === "pending").length;
  const rejectedCount = options.filter((opt) => statusFor(opt) === "rejected").length;

  const handleRequest = async (opt: RequestPermissionOption) => {
    const currentStatus = statusFor(opt);
    if (
      !resourceId ||
      currentStatus === "pending" ||
      currentStatus === "approved" ||
      submittingGrant
    ) {
      return;
    }
    setSubmittingGrant(opt.grant);
    setFeedback(null);
    try {
      const created = await PermissionsService.createRequest({
        resourceType,
        resourceId,
        requestedGrants: [opt.grant],
        message: opt.message ?? DEFAULT_MESSAGES[opt.grant] ?? "Solicito acceso a este permiso.",
      });
      setRequests((prev) => [
        {
          ...created,
          resourceType,
          resourceId,
          requestedGrants: [opt.grant],
          status: "pending",
        },
        ...prev,
      ]);
      const msg = "Solicitud enviada al propietario.";
      if (onToast) onToast("success", msg);
      else setFeedback({ type: "success", text: msg });
    } catch (err: unknown) {
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 409) {
        setRefreshTick((n) => n + 1);
        const msg = "Ya existe una solicitud pendiente.";
        if (onToast) onToast("error", msg);
        else setFeedback({ type: "error", text: msg });
      } else {
        const msg =
          status === 401
            ? "No tienes rol de sello sobre este recurso."
            : "No se pudo enviar la solicitud.";
        if (onToast) onToast("error", msg);
        else setFeedback({ type: "error", text: msg });
      }
    } finally {
      setSubmittingGrant(null);
    }
  };

  return (
    <div className="relative flex-shrink-0" ref={containerRef}>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={!resourceId}
        aria-expanded={open}
        aria-haspopup="menu"
        className={`glass-control inline-flex min-h-[44px] items-center gap-2 whitespace-nowrap rounded-full border px-[18px] py-[11px] text-[12.5px] font-semibold text-white/95 transition-all enabled:hover:border-[#FF8A3D]/40 enabled:hover:bg-white/[0.14] enabled:hover:text-white enabled:hover:shadow-[0_6px_18px_-6px_rgba(255,92,0,0.24)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5C00]/70 disabled:cursor-not-allowed disabled:opacity-60 ${
          open ? "border-[#FF8A3D]/45 bg-white/[0.14]" : "border-white/[0.12]"
        }`}
      >
        <ShieldCheck className="h-[15px] w-[15px] text-[#FF8A3D]" />
        <span>{buttonLabel}</span>
        {pendingCount > 0 && (
          <span
            title={`${pendingCount} solicitud(es) pendiente(s)`}
            className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#FF5C00]/25 px-1 text-[10px] font-bold text-[#FFB48A]"
          >
            {pendingCount}
          </span>
        )}
        {pendingCount === 0 && rejectedCount > 0 && (
          <span
            title={`${rejectedCount} solicitud(es) rechazada(s)`}
            className="h-2 w-2 rounded-full bg-[#FF8F92]"
            aria-hidden="true"
          />
        )}
        <ChevronDown
          className={`h-3.5 w-3.5 text-white/60 transition-transform duration-200 ${
            open ? "rotate-180 text-white" : ""
          }`}
        />
      </button>

      {open &&
        menuPos &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            style={{ top: menuPos.top, left: menuPos.left, width: menuPos.width }}
            className="glass-menu fixed z-[9999] rounded-[22px] p-3"
          >
            <div className="flex items-center justify-between gap-2 px-1.5 pb-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#FF8A3D]" />
                <span className="text-[13px] font-semibold text-white">Solicitar permisos</span>
              </div>
              {checking && <Loader2 className="h-3.5 w-3.5 animate-spin text-white/50" />}
            </div>

            <div className="h-px bg-white/10" />

            <ul className="mt-2 flex flex-col gap-2">
              {options.map((opt) => {
                const status = statusFor(opt);
                const isSubmitting = submittingGrant === opt.grant;
                const isActionable = status === null || status === "rejected";

                return (
                  <li
                    key={opt.grant}
                    className={`flex items-center justify-between gap-3 rounded-[16px] border p-2.5 transition-colors ${
                      status === "approved"
                        ? "border-[#45D39A]/25 bg-[#45D39A]/[0.07]"
                        : status === "pending"
                          ? "border-[#FF8A3D]/25 bg-[#FF5C00]/[0.07]"
                          : status === "rejected"
                            ? "border-[#E5484D]/25 bg-[#E5484D]/[0.07]"
                            : "border-white/[0.08] bg-white/[0.04] hover:bg-white/[0.07]"
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-semibold text-white">{opt.label}</p>
                      {opt.description && (
                        <p className="truncate text-[11px] text-white/55">{opt.description}</p>
                      )}
                    </div>

                    {status === "approved" ? (
                      <span className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-full border border-[#45D39A]/35 bg-[#45D39A]/[0.14] px-2.5 py-1 text-[11px] font-semibold text-[#6EE7B7]">
                        <CheckCircle2 className="h-3.5 w-3.5 text-[#45D39A]" />
                        Aceptado
                      </span>
                    ) : status === "pending" ? (
                      <span className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-full border border-[#FF8A3D]/35 bg-[#FF5C00]/[0.14] px-2.5 py-1 text-[11px] font-semibold text-[#FFB48A]">
                        <Clock3 className="h-3.5 w-3.5 text-[#FF8A3D]" />
                        Pendiente
                        <span
                          className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#FF8A3D]"
                          aria-hidden="true"
                        />
                      </span>
                    ) : status === "rejected" ? (
                      <button
                        type="button"
                        disabled={Boolean(submittingGrant)}
                        onClick={() => handleRequest(opt)}
                        title="Solicitud rechazada. Pulsa para volver a solicitar."
                        className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-full border border-[#E5484D]/40 bg-[#E5484D]/[0.14] px-2.5 py-1 text-[11px] font-semibold text-[#FF8F92] transition-colors enabled:cursor-pointer enabled:hover:border-[#E5484D]/60 enabled:hover:bg-[#E5484D]/[0.24] enabled:hover:text-[#FFB3B6] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {isSubmitting ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        <span>{isSubmitting ? "Enviando…" : "Rechazada"}</span>
                        {!isSubmitting && <RotateCcw className="h-3 w-3 text-white/75" />}
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!isActionable || Boolean(submittingGrant)}
                        onClick={() => handleRequest(opt)}
                        className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-full border border-white/[0.14] bg-white/[0.08] px-3 py-1 text-[11px] font-semibold text-white transition-colors enabled:cursor-pointer enabled:hover:border-[#FF8A3D]/50 enabled:hover:bg-[#FF5C00]/[0.20] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {isSubmitting && (
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FF8A3D]" />
                        )}
                        {isSubmitting ? "Enviando…" : "Solicitar"}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>

            {feedback && (
              <p
                className={`mt-2 px-1.5 text-[11px] ${
                  feedback.type === "error" ? "text-[#FF8F92]" : "text-[#45D39A]"
                }`}
              >
                {feedback.text}
              </p>
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
