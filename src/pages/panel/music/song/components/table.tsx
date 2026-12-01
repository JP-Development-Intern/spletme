import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  SongSplitsPanel,
  type SplitsPanelSection,
} from "@/components/splits/SongSplitsPanel";
import { RequestPermissionsMenu } from "@/components/music/RequestEditSplitButton";
import { SwitchTile } from "@/components/music/PermissionsModal";
import { PermissionsService } from "@/services/permissions";
import type { PermissionGrantKey, PermissionGrantee, SongViewer } from "@/types/permissions.types";
import PaymentConfirmationModal from "../../../../../components/modal/PaymentConfirmationModal";
import CollaboratorPaymentHistoryModal from "../../../../../components/modal/CollaboratorPaymentHistoryModal";
import { CollaboratorDetailModal } from "../../../../../components/collaborators/CollaboratorDetailModal";
import {
  RemoveSplitModal,
  type RemoveSplitTarget,
} from "../../../../../components/modal/RemoveSplitModal";
import {
  RemoveCollaboratorModal,
  type RemoveCollaboratorTarget,
} from "../../../../../components/modal/RemoveCollaboratorModal";
import {
  DollarSign,
  Plus,
  History,
  Users,
  Globe,
  Radio,
  CalendarRange,
  Pencil,
  Trash2,
  UserMinus,
  CircleCheck,
  Clock3,
  AlertCircle,
  ShieldCheck,
} from "lucide-react";
import { User as UserType } from "../../../../../models/user";
import PaymentsService from "@/services/payments";
import SongService from "@/services/songs";
import { songSplitsService } from "@/services/songSplits";
import type {
  SongSplitDistribution,
  SplitDistributionEntry,
  SplitPeriod,
} from "@/types/song-split.types";
import { formatPeriodRange, formatMonth, finalPeriodStart } from "@/utils/splitPeriods.utils";
import LocalStorageService from "@/services/localstorage";
import ValidationToastQueue, {
  ValidationToastItem,
  ValidationToastType,
} from "../../../../../components/alert/ValidationToastQueue";
import type { Collaborator } from "@/types";
import { describeSplitScope } from "@/utils/music.utils";
// FUNCIONALIDAD TEMPORAL — perfiles sin cuenta. Ver docs/PERFILES_TEMPORALES.md.
import { PlaceholderAvatar, PlaceholderChip } from "@/components/collaborators/PlaceholderAvatar";
import { isPlaceholderUser } from "@/services/placeholders";

interface Song {
  id?: string;
  _id?: string;
  trackTitle: string;
  artistName?: string;
  isrc?: string;
  ownerId?: string;
  owner?: { id: string; name: string; email: string };
  collaborators?: Array<{
    id: string;
    _id?: string;
    name: string;
    email: string;
    hasActiveSplit?: boolean;
  }>;
  totalNetIncome?: number;
  releases?: Array<{
    id: string;
    platform: string;
    country: string;
    reportMonth: string;
  }>;
  createdAt?: string;
  updatedAt?: string;
  viewer?: SongViewer;
  requesterRole?: "owner" | "collaborator" | "label";
  ownerEarnings?: number;
  collaboratorsEarnings?: number;
}

interface TableProps {
  collaborators: UserType[];
  songId?: string;
  song?: Song;
  isOwner?: boolean;
  /** Se pinta en la cabecera de la tarjeta, junto a las acciones de split. */
  headerAction?: ReactNode;
  /** Refresca los datos de la canción sin recargar la página ni cerrar el modal. */
  onRefresh?: () => void | Promise<void>;
}

/** Campos que el backend añade al colaborador y que `User` todavía no declara. */
type CollaboratorExtras = UserType & {
  _id?: string;
  amountPaid?: number | string;
  roles?: string[];
};

/** Lo que la canción trae sobre el split del owner, según de dónde venga poblado. */
type SongWithOwnerSplit = Omit<Song, "ownerId" | "owner"> & {
  ownerId?: string | { split?: unknown };
  owner?: { id: string; name: string; email: string; split?: unknown };
  ownerSplit?: unknown;
};

const extras = (collaborator: UserType): CollaboratorExtras => collaborator as CollaboratorExtras;

const collaboratorId = (collaborator: UserType): string =>
  String(extras(collaborator)._id || collaborator.id || "");

/** Fila ya resuelta: mezcla el colaborador con el alcance y el monto que da el backend. */
interface Row {
  key: string;
  userId: string;
  /** Split activo de esta fila; null cuando la persona aún no tiene ninguno. */
  splitId: string | null;
  name: string;
  email: string;
  isOwnerRow: boolean;
  percentage: number | null;
  amount: number | null;
  paid: number;
  pending: number;
  scope: { label: string; worldwide: boolean } | null;
  /** Tramos de vigencia del split, vacío cuando aplica siempre. */
  periods: SplitPeriod[];
  /**
   * Retención que el owner le cobra a esta persona, cuando pactó una distinta
   * de la suya general. `null` = paga la de siempre. Dato del owner: la fila
   * solo lo pinta cuando quien mira es el dueño.
   */
  ownerRate: number | null;
  /** FUNCIONALIDAD TEMPORAL — perfiles sin cuenta. */
  isPlaceholder: boolean;
  raw?: UserType;
  index: number;
}

/** Desglose de los tramos, incluido el final, para el tooltip. */
const periodsTitle = (periods: SplitPeriod[], fallback: number | null) => {
  const lines = periods.map((period) => `${formatPeriodRange(period)}: ${period.percentage}%`);
  const finalStart = finalPeriodStart(periods);
  if (fallback != null && finalStart) {
    lines.push(`${formatMonth(finalStart)} → siempre: ${fallback}%`);
  }
  lines.push("Los meses sin tramo no pagan nada.");
  return lines.join("\n");
};

const formatMoney = (value: number) =>
  value.toLocaleString("es-CO", { style: "currency", currency: "USD", minimumFractionDigits: 2 });

function getInitials(name: string) {
  return (
    name
      .split(" ")
      .slice(0, 2)
      .map((n) => n[0] ?? "")
      .join("")
      .toUpperCase() || "?"
  );
}

const idOf = (ref: SplitDistributionEntry["userId"]): string =>
  typeof ref === "string" ? ref : String(ref?._id ?? ref?.id ?? "");

const SONG_VIEW_OPTIONS: { key: PermissionGrantKey; label: string }[] = [
  { key: "viewIncome", label: "Ver ingresos" },
  { key: "viewStreams", label: "Ver streams" },
  { key: "viewCollaborators", label: "Ver colaboradores" },
  { key: "viewDocuments", label: "Ver documentos" },
];

const SONG_LABEL_OPTIONS: { key: PermissionGrantKey; label: string }[] = [
  { key: "canEditSplits", label: "Editar splits" },
  { key: "canInviteCollaborators", label: "Invitar colaboradores" },
  { key: "canViewOwnerData", label: "Ver datos del owner" },
];

const hasCustomGrants = (grantee: PermissionGrantee, key?: PermissionGrantKey) => {
  if (!grantee.explicit) return false;
  if (key) return grantee.explicit[key] !== undefined;
  return Object.keys(grantee.explicit).length > 0;
};

/** Traduce el alcance del split a una frase corta. */
const scopeOf = (entry?: SplitDistributionEntry | null) => describeSplitScope(entry);

export default function Table({
  collaborators,
  songId,
  song,
  isOwner = false,
  headerAction,
  onRefresh,
}: TableProps) {
  // Tu parte, el reparto, invitar y las personas sin cuenta viven en un mismo
  // panel; esto dice con qué sección se abre, o null si está cerrado.
  const [panelSection, setPanelSection] = useState<SplitsPanelSection | null>(null);
  // FUNCIONALIDAD TEMPORAL — perfiles sin cuenta.
  const [isPaymentConfirmationOpen, setIsPaymentConfirmationOpen] = useState(false);
  const [distribution, setDistribution] = useState<SongSplitDistribution | null>(null);
  const [historyModal, setHistoryModal] = useState<{
    open: boolean;
    id: string;
    name: string;
    pending: number;
  }>({ open: false, id: "", name: "", pending: 0 });
  const [paymentData, setPaymentData] = useState<{
    collaboratorId: string;
    collaboratorName: string;
    collaboratorEmail: string;
    amount: number;
    songId: string;
  } | null>(null);
  const [toasts, setToasts] = useState<ValidationToastItem[]>([]);
  const [detailCollaborator, setDetailCollaborator] = useState<Collaborator | null>(null);
  const [removeTarget, setRemoveTarget] = useState<RemoveSplitTarget | null>(null);
  const [unlinkTarget, setUnlinkTarget] = useState<RemoveCollaboratorTarget | null>(null);
  const [showPermissions, setShowPermissions] = useState(false);
  const [songGrantees, setSongGrantees] = useState<PermissionGrantee[]>([]);
  const [permissionsLoading, setPermissionsLoading] = useState(false);
  const [permissionsError, setPermissionsError] = useState<string | null>(null);

  const currentUser = LocalStorageService.getItem("user");
  const rawUserType = String(
    currentUser?.role ||
      currentUser?.type ||
      currentUser?.userType ||
      currentUser?.accountType ||
      "",
  ).toLowerCase();
  const isLabelUser = rawUserType.includes("label");
  const songWithSplit = song as SongWithOwnerSplit | undefined;
  const ownerIdRef = songWithSplit?.ownerId;
  const hasOwnerSplit = Boolean(
    (typeof ownerIdRef === "object" ? ownerIdRef?.split : undefined) ||
      songWithSplit?.owner?.split ||
      songWithSplit?.ownerSplit,
  );
  // El rol y los permisos vienen por canción en `song.viewer` (no hay rol global).
  const viewer = song?.viewer;
  const viewerGrants = viewer?.grants ?? {};
  const isViewerOwner = viewer ? viewer.role === "owner" || viewer.full : false;
  const isViewerLabel = viewer ? viewer.role === "label" : isLabelUser;
  const canManageSplits = viewer
    ? isViewerOwner || (isViewerLabel && Boolean(viewerGrants.canEditSplits))
    : song?.requesterRole === "owner";
  const canManagePermissions = viewer
    ? isViewerOwner || (isViewerLabel && Boolean(viewerGrants.canManagePermissions))
    : isOwner;
  const canInviteCollaborators = viewer
    ? isViewerOwner || (isViewerLabel && Boolean(viewerGrants.canInviteCollaborators))
    : Boolean(isOwner);

  // El alcance de cada split y el monto que le toca solo vienen en la distribución.
  useEffect(() => {
    if (!songId) return;
    let active = true;
    songSplitsService
      .getSongSplits(songId)
      .then((data) => {
        if (active) setDistribution(data);
      })
      .catch(() => {
        if (active) setDistribution(null);
      });
    return () => {
      active = false;
    };
  }, [songId]);

  useEffect(() => {
    if (!canManagePermissions || !songId) return;
    let active = true;
    setPermissionsLoading(true);
    setPermissionsError(null);
    PermissionsService.list("song", songId)
      .then((data) => {
        if (active) setSongGrantees(data);
      })
      .catch(() => {
        if (active) setPermissionsError("No se pudieron cargar los permisos de esta canción.");
      })
      .finally(() => {
        if (active) setPermissionsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canManagePermissions, songId]);

  const handleGlobalSongToggle = async (key: PermissionGrantKey) => {
    if (!songId) return;
    const targets = songGrantees.filter((g) => !hasCustomGrants(g, key));
    if (targets.length === 0) {
      addToast("info", "Todos los participantes tienen permisos personalizados en este ajuste.");
      return;
    }
    const next = !targets.every((g) => Boolean(g.grants[key]));
    const previous = songGrantees;
    setPermissionsError(null);
    setSongGrantees((current) =>
      current.map((g) =>
        hasCustomGrants(g, key) ? g : { ...g, grants: { ...g.grants, [key]: next } },
      ),
    );
    try {
      await Promise.all(
        targets.map((g) =>
          PermissionsService.set("song", songId, g.userId, { ...g.grants, [key]: next }, {
            role: g.role,
          }),
        ),
      );
    } catch {
      setSongGrantees(previous);
      setPermissionsError("No se pudieron actualizar los permisos globales de la canción.");
    }
  };

  const handleIndividualSongToggle = async (grantee: PermissionGrantee, key: PermissionGrantKey) => {
    if (!songId) return;
    const next = !grantee.grants[key];
    const previous = songGrantees;
    setPermissionsError(null);
    setSongGrantees((current) =>
      current.map((g) =>
        g.userId === grantee.userId && g.role === grantee.role
          ? {
              ...g,
              grants: { ...g.grants, [key]: next },
              explicit: { ...(g.explicit ?? {}), [key]: next },
            }
          : g,
      ),
    );
    try {
      await PermissionsService.set("song", songId, grantee.userId, {
        ...grantee.grants,
        [key]: next,
      }, { role: grantee.role });
    } catch {
      setSongGrantees(previous);
      setPermissionsError("No se pudo guardar el permiso individual.");
    }
  };

  const addToast = (type: ValidationToastType, message: string) => {
    setToasts((prev) => [
      ...prev,
      { id: Date.now() + Math.floor(Math.random() * 1000), type, message },
    ]);
  };

  const dequeueToast = (id: number) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  };

  const handleOpenSplitsModal = () => {
    if (isViewerLabel && !hasOwnerSplit) {
      addToast("error", "Todavía no se pueden repartir splits en esta canción.");
      return;
    }
    setPanelSection("split");
  };

  /**
   * Suelta el split de la fila. El backend hace soft delete y deja el rastro en
   * el historial; la página se relee entera porque los montos de arriba salen
   * del mismo reparto que acaba de cambiar.
   */
  const handleRemoveSplit = async (splitId: string) => {
    await songSplitsService.deleteSplit(splitId);
    addToast("success", "Split retirado. Queda registrado en el historial.");
    setTimeout(() => window.location.reload(), 600);
  };

  /**
   * Desvincula a un colaborador de la canción. El backend deshace de una vez el
   * vínculo, su acceso y el split; aquí solo hay que releer la página, porque
   * cambian tanto la tabla como los montos de arriba.
   */
  const handleRemoveCollaborator = async (collaboratorId: string) => {
    await SongService.removeCollaborator(songId || "", collaboratorId);
    addToast("success", "Colaborador quitado de la canción.");
    setTimeout(() => window.location.reload(), 600);
  };

  const openRemoveCollaborator = (row: Row) => {
    setUnlinkTarget({
      collaboratorId: row.userId,
      name: row.name,
      email: row.email,
      percentage: row.percentage,
      pending: row.pending,
    });
  };

  const openRemoveSplit = (row: Row) => {
    if (!row.splitId) return;
    setRemoveTarget({
      splitId: row.splitId,
      name: row.isOwnerRow ? "El owner" : row.name,
      isOwnerSplit: row.isOwnerRow,
      percentage: row.percentage,
      scope: row.scope,
      pending: row.pending,
    });
  };

  // Si el owner aprueba un permiso, se recarga la canción para tomar el nuevo `viewer.grants`.
  useEffect(() => {
    const onUpdated = () => {
      onRefresh?.();
    };
    window.addEventListener("permissions-updated", onUpdated);
    return () => window.removeEventListener("permissions-updated", onUpdated);
  }, [onRefresh]);

  const refreshInPlace = async () => {
    if (songId) {
      try {
        const data = await songSplitsService.getSongSplits(songId);
        setDistribution(data);
      } catch {
        /* silencioso */
      }
    }
    await onRefresh?.();
  };

  const handleOwnerSplitCreated = () => {
    refreshInPlace();
  };

  const openPaymentConfirmation = (
    collaboratorId: string,
    collaboratorName: string,
    collaboratorEmail: string,
    amount: number,
    targetSongId: string,
  ) => {
    setPaymentData({
      collaboratorId,
      collaboratorName,
      collaboratorEmail,
      amount,
      songId: targetSongId,
    });
    setIsPaymentConfirmationOpen(true);
  };

  const AVATAR_DETAIL_PALETTE = [
    { bg: "#FED7AA", text: "#9A3412" },
    { bg: "#DBEAFE", text: "#1E40AF" },
    { bg: "#FCE7F3", text: "#9D174D" },
    { bg: "#D1FAE5", text: "#065F46" },
    { bg: "#EDE9FE", text: "#5B21B6" },
    { bg: "#FEF3C7", text: "#92400E" },
  ];

  const openCollaboratorDetail = (collaborator: UserType, idx: number) => {
    const palette = AVATAR_DETAIL_PALETTE[idx % AVATAR_DETAIL_PALETTE.length];
    const adapted: Collaborator = {
      id: collaboratorId(collaborator),
      name: collaborator.name || "",
      email: collaborator.email || "",
      initials: getInitials(collaborator.name || "?"),
      avatarBg: palette.bg,
      avatarText: palette.text,
      songs: 1,
      songPresencePercentage: 0,
      paid: parseFloat(String(extras(collaborator).amountPaid || 0)),
      amountOwed: parseFloat(String(collaborator.amountToPay || 0)),
      amountPending: parseFloat(String(collaborator.amountToPay || 0)),
      status: "active",
      roles: extras(collaborator).roles ?? [],
    };
    setDetailCollaborator(adapted);
  };

  const paymentToCollaborator = async () => {
    if (!paymentData) return;
    // Cobro ACH dirigido a un solo colaborador (su pendiente) y payout vía Wise.
    const response = await PaymentsService.payRoyalties(
      paymentData.songId,
      paymentData.collaboratorId,
    );
    if (response.error) {
      throw new Error(response.message || "Error al procesar el pago");
    }
  };

  /** Owner primero y luego los colaboradores, cada uno con su alcance resuelto. */
  const rows = useMemo<Row[]>(() => {
    const byUser = new Map<string, SplitDistributionEntry>();
    for (const entry of distribution?.collaborators ?? []) {
      const id = idOf(entry.userId);
      if (id) byUser.set(id, entry);
    }

    // Para quien no es el dueño, el owner no existe en esta tabla: ni su fila,
    // ni su porcentaje, ni su monto. Ver `utils/ownerVisibility.ts`.
    const ownerEntry = isOwner ? (distribution?.owner ?? null) : null;
    const ownerRow: Row[] = ownerEntry
      ? [
          {
            key: "owner",
            userId: idOf(ownerEntry.userId),
            splitId: ownerEntry.splitId ? String(ownerEntry.splitId) : null,
            name: isOwner ? "Tú (owner)" : song?.owner?.name || "El owner",
            email: song?.owner?.email || "",
            isOwnerRow: true,
            percentage: ownerEntry.percentage ?? null,
            amount: ownerEntry.amount ?? null,
            paid: 0,
            pending: 0,
            scope: scopeOf(ownerEntry),
            periods: ownerEntry.periods ?? [],
            ownerRate: null,
            isPlaceholder: false,
            index: -1,
          },
        ]
      : [];

    const collaboratorRows: Row[] = (collaborators ?? []).map((collaborator, index) => {
      const id = collaboratorId(collaborator);
      const entry = byUser.get(id);
      const pending = Number(collaborator.amountToPay ?? 0) || 0;
      return {
        key: id || `collaborator-${index}`,
        userId: id,
        splitId: entry?.splitId ? String(entry.splitId) : null,
        name: collaborator.name || "—",
        email: collaborator.email || "",
        isOwnerRow: false,
        percentage:
          entry?.percentage ??
          (collaborator.percentage != null ? Number(collaborator.percentage) : null),
        amount: entry?.amount ?? null,
        paid: Number(extras(collaborator).amountPaid ?? 0) || 0,
        pending,
        scope: scopeOf(entry),
        periods: entry?.periods ?? [],
        // Solo el dueño ve lo que retiene: para el resto ni llega a la fila,
        // así el render no puede enseñarlo por descuido.
        ownerRate: isOwner ? (entry?.ownerRate ?? null) : null,
        isPlaceholder: isPlaceholderUser(collaborator),
        raw: collaborator,
        index,
      };
    });

    return [...ownerRow, ...collaboratorRows];
  }, [collaborators, distribution, isOwner, song]);

  // El split del owner no compite con el de los colaboradores: sale antes. De
  // $1.000 con un owner al 20%, el owner cobra $200 y los colaboradores se
  // reparten los $800 restantes, que son su 100%. Por eso `assigned` mide solo
  // el pool: sumar ambas bases daba lecturas imposibles como "120% asignado".
  const ownerPct = rows.find((row) => row.isOwnerRow)?.percentage ?? 0;
  const assigned = rows
    .filter((row) => !row.isOwnerRow)
    .reduce((sum, row) => sum + (row.percentage ?? 0), 0);
  const hasCollaboratorRows = rows.some((row) => !row.isOwnerRow);
  // Mientras alguien del pool conserve su split, quitar el del owner les subiría
  // lo devengado: el backend lo rechaza y aquí el botón sale apagado.
  const poolSplitsActive = rows.filter((row) => !row.isOwnerRow && row.splitId).length;
  const distributable = distribution?.collaboratorsPool ?? 0;
  // Con tramos de vigencia en juego, sumar los porcentajes deja de describir el
  // reparto: dos personas al 80% no se pisan si cobran en meses distintos. El
  // encabezado y el pie dejan entonces de anunciar un total que no se cumple.
  const hasPeriods = rows.some((row) => row.periods.length > 0);
  const balanced = Math.round(assigned) === 100;
  const overflow = Math.round(assigned) > 100;

  const currentUserId = String(currentUser?._id ?? currentUser?.id ?? currentUser?.userId ?? "");
  const currentUserEmail = String(currentUser?.email ?? "").toLowerCase();
  const collaboratorRows = rows.filter((row) => !row.isOwnerRow);
  const isOnlySelfView =
    !isOwner &&
    collaboratorRows.length === 1 &&
    ((currentUserId !== "" && collaboratorRows[0].userId === currentUserId) ||
      (currentUserEmail !== "" &&
        String(collaboratorRows[0].email ?? "").toLowerCase() === currentUserEmail));

  return (
    <>
      <ValidationToastQueue toasts={toasts} onDequeue={dequeueToast} />
      {detailCollaborator && (
        <CollaboratorDetailModal
          collaborator={detailCollaborator}
          onClose={() => setDetailCollaborator(null)}
          isOwner={isOwner}
        />
      )}

      {unlinkTarget && (
        <RemoveCollaboratorModal
          target={unlinkTarget}
          songTitle={song?.trackTitle}
          onClose={() => setUnlinkTarget(null)}
          onConfirm={handleRemoveCollaborator}
        />
      )}

      {removeTarget && (
        <RemoveSplitModal
          target={removeTarget}
          songTitle={song?.trackTitle}
          onClose={() => setRemoveTarget(null)}
          onConfirm={handleRemoveSplit}
        />
      )}

      <SongSplitsPanel
        isOpen={panelSection !== null}
        initialSection={panelSection ?? "split"}
        onClose={() => setPanelSection(null)}
        songId={songId || ""}
        song={song || { trackTitle: "" }}
        collaborators={collaborators}
        releaseMonth={distribution?.releaseAnchorMonth ?? null}
        showOwnerContext={isOwner}
        canEditOwnerSplit={Boolean(isOwner && song?.requesterRole === "owner")}
        canManageSplits={canManageSplits}
        splitsBlockedReason={
          isViewerLabel && !hasOwnerSplit
            ? "Todavía no se pueden repartir splits en esta canción."
            : null
        }
        canInvite={canInviteCollaborators}
        canAddPlaceholders={Boolean(isOwner && song?.requesterRole === "owner")}
        onOwnerSplitCreated={handleOwnerSplitCreated}
        onSplitsSaved={refreshInPlace}
        onPlaceholderAttached={refreshInPlace}
        onCollaboratorAdded={refreshInPlace}
      />
      <CollaboratorPaymentHistoryModal
        isOpen={historyModal.open}
        onClose={() => setHistoryModal({ open: false, id: "", name: "", pending: 0 })}
        songId={songId || ""}
        collaboratorId={historyModal.id}
        collaboratorName={historyModal.name}
        songTitle={song?.trackTitle}
        pendingAmount={historyModal.pending}
      />
      <PaymentConfirmationModal
        isOpen={isPaymentConfirmationOpen}
        onClose={() => {
          setIsPaymentConfirmationOpen(false);
          setPaymentData(null);
        }}
        onConfirm={paymentToCollaborator}
        collaboratorName={paymentData?.collaboratorName || ""}
        collaboratorEmail={paymentData?.collaboratorEmail || ""}
        amount={paymentData?.amount || 0}
        currency="USD"
        songTitle={song?.trackTitle}
      />

      <section className="glass overflow-hidden rounded-[28px]">
        <header className="flex flex-wrap items-center justify-between gap-3.5 px-6 py-5">
          <div className="flex flex-col gap-0.5">
            <h3 className="font-display text-[19px] font-medium tracking-[-0.005em] text-white">
              {isOnlySelfView ? "Tu split en esta canción" : "Quién cobra de esta canción"}
            </h3>
            <p
              className={`text-[12.5px] font-medium ${
                isOnlySelfView || hasPeriods
                  ? "text-white/65"
                  : balanced
                    ? "text-[#45D39A]"
                    : "text-[#FF8A3D]"
              }`}
            >
              {isOnlySelfView
                ? "Solo tienes acceso a tu propio registro"
                : rows.length === 0
                  ? "Todavía no hay nadie asignado"
                  : !hasCollaboratorRows
                    ? "Solo cobras tú · aún no reparte con nadie"
                    : hasPeriods
                      ? "El reparto cambia según el mes · hay splits con tramos por fechas"
                      : overflow
                        ? `Los colaboradores suman ${Math.round(assigned)}%: se pasan del 100%`
                        : balanced
                          ? "El 100% está repartido · no sobra nada"
                          : `Falta repartir ${Math.max(0, 100 - Math.round(assigned))}%`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 lg:flex-nowrap">
            {isViewerLabel &&
              songId &&
              (!canManageSplits || !canInviteCollaborators || !canManagePermissions) && (
                <RequestPermissionsMenu
                  resourceType="song"
                  resourceId={songId}
                  onToast={addToast}
                  options={[
                    {
                      grant: "canEditSplits",
                      label: "Editar splits",
                      description: "Modificar porcentajes del reparto",
                      granted: canManageSplits,
                    },
                    {
                      grant: "canInviteCollaborators",
                      label: "Invitar colaboradores",
                      description: "Sumar participantes a la canción",
                      granted: canInviteCollaborators,
                    },
                    {
                      grant: "canManagePermissions",
                      label: "Gestionar permisos",
                      description: "Configurar accesos de colaboradores",
                      granted: canManagePermissions,
                    },
                  ]}
                />
              )}
            {canManagePermissions && songId && (
              <div
                role="tablist"
                aria-label="Vista de la tabla"
                className="flex items-center gap-0.5 rounded-full bg-black/[0.22] p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={!showPermissions}
                  onClick={() => setShowPermissions(false)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5C00]/70 ${
                    !showPermissions
                      ? "bg-[#F7EDE6]/[0.92] font-semibold text-[#1C1D22]"
                      : "font-medium text-white/70 hover:text-white"
                  }`}
                >
                  <Users className="h-3.5 w-3.5" />
                  Colaboradores
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={showPermissions}
                  onClick={() => setShowPermissions(true)}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[12px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5C00]/70 ${
                    showPermissions
                      ? "bg-[#F7EDE6]/[0.92] font-semibold text-[#1C1D22]"
                      : "font-medium text-white/70 hover:text-white"
                  }`}
                >
                  <ShieldCheck className="h-3.5 w-3.5" />
                  Permisos
                </button>
              </div>
            )}
            {/* Un solo acceso: tu parte, el reparto, invitar y las personas sin
                cuenta están en el mismo panel, cada una en su sección. */}
            {(canManageSplits || isOwner) && (
              <button
                type="button"
                onClick={handleOpenSplitsModal}
                className="inline-flex items-center gap-[7px] rounded-full bg-[#FF5C00] px-4 py-2.5 text-[12px] font-semibold text-white shadow-[0_8px_20px_-6px_rgba(255,92,0,0.35)] transition-colors hover:bg-[#EA580C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
              >
                <Users className="h-3.5 w-3.5" />
                Splits y personas
              </button>
            )}
            {headerAction}
          </div>
        </header>

        <div className="h-px bg-white/[0.09]" />

        {showPermissions && canManagePermissions ? (
          <div className="px-6 py-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-[13.5px] font-semibold text-white">
                  Permisos globales de la canción
                </h4>
                <p className="text-[11.5px] text-white/60">
                  Se aplican a todos los colaboradores de esta canción que no tengan permisos personalizados.
                </p>
              </div>
            </div>

            {permissionsError && (
              <div
                role="alert"
                className="mb-3 flex items-center gap-2 rounded-[14px] border border-[#E5484D]/30 bg-[#E5484D]/[0.14] px-3.5 py-2 text-[12px] text-[#FF8F92]"
              >
                <AlertCircle className="h-4 w-4 flex-shrink-0" />
                <span>{permissionsError}</span>
              </div>
            )}

            {permissionsLoading ? (
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-[52px] animate-pulse rounded-[14px] bg-white/[0.06]" />
                ))}
              </div>
            ) : songGrantees.length === 0 ? (
              <p className="rounded-[16px] border border-white/[0.08] bg-white/[0.03] px-4 py-4 text-[12px] text-white/60">
                Aún no hay colaboradores o sellos con acceso a esta canción.
              </p>
            ) : (
              <div className="flex flex-col gap-5">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {SONG_VIEW_OPTIONS.map(({ key, label }) => {
                    const nonCustom = songGrantees.filter((g) => !hasCustomGrants(g, key));
                    const checked =
                      nonCustom.length > 0 && nonCustom.every((g) => Boolean(g.grants[key]));
                    return (
                      <SwitchTile
                        key={key}
                        label={label}
                        checked={checked}
                        disabled={nonCustom.length === 0}
                        onChange={() => handleGlobalSongToggle(key)}
                      />
                    );
                  })}
                </div>

                <div className="flex flex-col gap-2.5">
                  <p className="font-mono text-[9.5px] font-semibold tracking-[1.2px] text-white/55">
                    PERMISOS INDIVIDUALES EN ESTA CANCIÓN
                  </p>
                  <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                    {songGrantees.map((grantee) => {
                      const isLabel = grantee.role === "label";
                      const isCustom = hasCustomGrants(grantee);
                      return (
                        <div
                          key={`${grantee.userId}:${grantee.role}`}
                          className={`flex flex-col gap-2.5 rounded-[18px] border p-3.5 ${
                            isCustom
                              ? "border-[#FF8A3D]/40 bg-[#FF5C00]/[0.06]"
                              : "border-white/[0.09] bg-white/[0.04]"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <p className="truncate text-[12.5px] font-semibold text-white">
                                  {grantee.name}
                                </p>
                                {isCustom && (
                                  <span className="flex-shrink-0 rounded-full bg-[#FF5C00]/[0.20] px-2 py-0.5 text-[9.5px] font-semibold text-[#FFB48A]">
                                    Personalizado
                                  </span>
                                )}
                              </div>
                              <p className="truncate text-[11px] text-white/55">{grantee.email}</p>
                            </div>
                            <span
                              className={`flex-shrink-0 rounded-full px-2 py-0.5 font-mono text-[9px] font-semibold tracking-[1px] ${
                                isLabel
                                  ? "bg-[#FF5C00]/[0.16] text-[#FF9A5C]"
                                  : "border border-white/[0.12] bg-white/[0.06] text-white/70"
                              }`}
                            >
                              {isLabel ? "SELLO" : "COLABORADOR"}
                            </span>
                          </div>
                          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                            {SONG_VIEW_OPTIONS.map(({ key, label }) => (
                              <SwitchTile
                                key={key}
                                label={label}
                                checked={Boolean(grantee.grants[key])}
                                inherited={
                                  grantee.explicit ? grantee.explicit[key] === undefined : true
                                }
                                onChange={() => handleIndividualSongToggle(grantee, key)}
                              />
                            ))}
                            {isLabel &&
                              SONG_LABEL_OPTIONS.map(({ key, label }) => (
                                <SwitchTile
                                  key={key}
                                  label={label}
                                  checked={Boolean(grantee.grants[key])}
                                  inherited={
                                    grantee.explicit ? grantee.explicit[key] === undefined : true
                                  }
                                  onChange={() => handleIndividualSongToggle(grantee, key)}
                                />
                              ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2.5 py-16 text-center">
            <span className="grid h-[58px] w-[58px] place-items-center rounded-[20px] bg-[#FF5C00]/15">
              <Users className="h-6 w-6 text-[#FF8A3D]" />
            </span>
            <p className="text-[15px] font-semibold text-white">Nadie cobra de esta canción</p>
            <p className="max-w-[400px] text-[13px] text-white/65">
              Reparte los splits para decidir quién cobra y cuánto le toca de lo que entra.
            </p>
            {canManageSplits && (
              <button
                type="button"
                onClick={handleOpenSplitsModal}
                className="mt-1 inline-flex items-center gap-[7px] rounded-full bg-[#FF5C00] px-4 py-2.5 text-[12px] font-semibold text-white shadow-[0_8px_20px_-6px_rgba(255,92,0,0.35)] transition-colors hover:bg-[#EA580C] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
              >
                <Plus className="h-3.5 w-3.5" />
                Repartir splits
              </button>
            )}
          </div>
        ) : (
          <>
            <div className="hidden items-center gap-3.5 px-6 py-[13px] lg:flex">
              <span className="flex-1 font-mono text-[9.5px] font-medium tracking-[1.2px] text-white/50">
                COLABORADOR
              </span>
              <span className="w-[152px] font-mono text-[9.5px] font-medium tracking-[1.2px] text-white/50">
                ALCANCE
              </span>
              <span className="w-[70px] font-mono text-[9.5px] font-medium tracking-[1.2px] text-white/50">
                {ownerPct > 0 ? "% SOBRE" : "%"}
              </span>
              <span className="w-[130px] font-mono text-[9.5px] font-medium tracking-[1.2px] text-white/50">
                LE CORRESPONDE
              </span>
              <span className="w-[148px] font-mono text-[9.5px] font-medium tracking-[1.2px] text-white/50">
                ESTADO
              </span>
              <span className="w-[186px]" />
            </div>

            <div className="h-px bg-white/[0.09]" />

            <ul>
              {rows.map((row, index) => (
                <li key={row.key}>
                  {index > 0 && <div className="h-px bg-white/[0.09]" />}
                  <div
                    className={`flex flex-wrap items-center gap-3.5 px-6 py-3 transition-colors ${
                      row.isOwnerRow ? "bg-[#FF5C00]/[0.08]" : "hover:bg-white/[0.04]"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        !row.isOwnerRow && row.raw && openCollaboratorDetail(row.raw, row.index)
                      }
                      disabled={row.isOwnerRow}
                      className="flex min-w-[200px] flex-1 items-center gap-3 text-left rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5C00]/70 disabled:cursor-default"
                    >
                      {row.isPlaceholder ? (
                        <PlaceholderAvatar name={row.name} onGlass />
                      ) : (
                        <span
                          className={`grid h-[38px] w-[38px] shrink-0 place-items-center rounded-full text-[11.5px] font-semibold text-white ${
                            row.isOwnerRow ? "bg-[#FF5C00]" : "border-2 border-white/25 bg-[#1C1D22]"
                          }`}
                        >
                          {getInitials(row.name)}
                        </span>
                      )}
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-[13px] font-semibold text-white">
                            {row.name}
                          </span>
                          {row.isPlaceholder && <PlaceholderChip onGlass />}
                          {!row.isOwnerRow &&
                            isOwner &&
                            songGrantees.some(
                              (g) =>
                                hasCustomGrants(g) &&
                                (g.userId === row.userId ||
                                  (row.email !== "" &&
                                    g.email?.toLowerCase() === row.email.toLowerCase())),
                            ) && (
                              <span
                                title="Este usuario tiene permisos personalizados distintos a los globales"
                                className="inline-flex flex-shrink-0 items-center gap-1 rounded-full bg-[#FF5C00]/[0.16] px-2 py-0.5 text-[10px] font-semibold text-[#FF9A5C]"
                              >
                                <ShieldCheck className="h-2.5 w-2.5" />
                                Permisos propios
                              </span>
                            )}
                        </span>
                        <span className="truncate text-[11px] text-white/50">
                          {row.isPlaceholder ? "Todavía no se ha registrado" : row.email || "—"}
                        </span>
                      </span>
                    </button>

                    <span className="flex w-[152px] flex-col gap-0.5">
                      <span className="flex items-center gap-1.5">
                        {row.scope ? (
                          <>
                            {row.scope.worldwide ? (
                              <Globe className="h-3 w-3 shrink-0 text-white/50" />
                            ) : (
                              <Radio className="h-3 w-3 shrink-0 text-white/50" />
                            )}
                            <span className="truncate text-[11px] text-white/65">
                              {row.scope.label}
                            </span>
                          </>
                        ) : (
                          <span className="text-[11px] text-white/50">Sin split</span>
                        )}
                      </span>
                      {row.periods.length > 0 && (
                        <span
                          title={periodsTitle(row.periods, row.percentage)}
                          className="flex cursor-help items-center gap-1.5"
                        >
                          <CalendarRange className="h-3 w-3 shrink-0 text-[#FF8A3D]" />
                          <span className="truncate text-[10.5px] text-[#FF8A3D]">
                            {row.periods.length === 1
                              ? formatPeriodRange(row.periods[0])
                              : `${row.periods.length} tramos por fechas`}
                          </span>
                        </span>
                      )}
                    </span>

                    <span className="flex w-[70px] flex-col">
                      <span
                        className="font-mono text-[14px] font-semibold text-white"
                        title={
                          row.periods.length > 0
                            ? periodsTitle(row.periods, row.percentage)
                            : undefined
                        }
                      >
                        {row.periods.length > 0 ? (
                          <span className="cursor-help text-[12px] text-[#FF8A3D]">varía</span>
                        ) : row.percentage != null ? (
                          `${row.percentage}%`
                        ) : (
                          "—"
                        )}
                      </span>
                      {row.percentage != null && (row.periods.length > 0 || ownerPct > 0) && (
                        <span className="font-mono text-[9.5px] leading-tight text-white/50">
                          {row.periods.length > 0
                            ? "según el mes"
                            : row.isOwnerRow
                              ? "del total"
                              : row.ownerRate != null
                                ? `del reparto · te queda el ${row.ownerRate}%`
                                : "del reparto"}
                        </span>
                      )}
                    </span>

                    <span className="w-[130px] font-mono text-[13px] font-semibold text-[#45D39A]">
                      {row.amount != null ? formatMoney(row.amount) : "—"}
                    </span>

                    <span className="w-[148px]">
                      <StatusChip row={row} />
                    </span>

                    <span className="flex w-[186px] items-center justify-end gap-1.5">
                      {!row.isOwnerRow && (
                        <>
                          <IconButton
                            label="Editar el split"
                            onClick={handleOpenSplitsModal}
                            disabled={!canManageSplits}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </IconButton>
                          <IconButton
                            label="Ver sus pagos"
                            onClick={() =>
                              setHistoryModal({
                                open: true,
                                id: row.userId,
                                name: row.name,
                                pending: row.pending,
                              })
                            }
                          >
                            <History className="h-3.5 w-3.5" />
                          </IconButton>
                          {row.pending > 0 && isOwner && (
                            <IconButton
                              label={`Pagarle ${formatMoney(row.pending)}`}
                              accent
                              onClick={() =>
                                openPaymentConfirmation(
                                  row.userId,
                                  row.name,
                                  row.email,
                                  row.pending,
                                  songId || "",
                                )
                              }
                            >
                              <DollarSign className="h-3.5 w-3.5" />
                            </IconButton>
                          )}
                          {row.splitId && canManageSplits && (
                            <IconButton
                              label="Quitar su split de esta canción"
                              danger
                              onClick={() => openRemoveSplit(row)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </IconButton>
                          )}
                          {canManageSplits && (
                            <IconButton
                              label="Quitar de la canción"
                              danger
                              onClick={() => openRemoveCollaborator(row)}
                            >
                              <UserMinus className="h-3.5 w-3.5" />
                            </IconButton>
                          )}
                        </>
                      )}
                      {row.isOwnerRow && isOwner && song?.requesterRole === "owner" && (
                        <>
                          <IconButton
                            label="Editar mi split"
                            onClick={() => setPanelSection("owner")}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </IconButton>
                          {row.splitId && (
                            <IconButton
                              label={
                                poolSplitsActive > 0
                                  ? "Quita antes los splits de los colaboradores"
                                  : "Quitar mi split de esta canción"
                              }
                              danger
                              disabled={poolSplitsActive > 0}
                              onClick={() => openRemoveSplit(row)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </IconButton>
                          )}
                        </>
                      )}
                    </span>
                  </div>
                </li>
              ))}
            </ul>

            <div className="h-px bg-white/[0.09]" />

            <footer className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5">
              {isOnlySelfView ? (
                <span className="text-[12px] text-white/65">
                  Tu participación en esta canción
                </span>
              ) : (
                <span className="flex items-center gap-2.5">
                  {hasPeriods ? (
                    <CalendarRange className="h-3.5 w-3.5 text-[#FF8A3D]" />
                  ) : balanced ? (
                    <CircleCheck className="h-3.5 w-3.5 text-[#45D39A]" />
                  ) : (
                    <AlertCircle className="h-3.5 w-3.5 text-[#FF8A3D]" />
                  )}
                  <span
                    className={`text-[12px] font-semibold ${
                      hasPeriods ? "text-white/65" : balanced ? "text-[#45D39A]" : "text-[#FF8A3D]"
                    }`}
                  >
                    {hasPeriods
                      ? "El reparto varía por mes"
                      : `${Math.round(assigned)}% repartido entre colaboradores`}
                  </span>
                  <span className="text-[12px] text-white/50">·</span>
                  <span className="text-[12px] text-white/65">
                    {rows.length} {rows.length === 1 ? "participante" : "participantes"}
                    {isOwner && distributable > 0
                      ? ` sobre ${formatMoney(distributable)} repartibles`
                      : ""}
                  </span>
                </span>
              )}
              <span className="text-[11px] text-white/50">
                El alcance limita en qué países o plataformas aplica cada split
              </span>
            </footer>

            {ownerPct > 0 && (
              <p className="px-6 pb-3.5 text-[11px] leading-relaxed text-white/50">
                Tu {ownerPct}% de owner se retiene de la parte de cada uno y no ocupa sitio en el
                reparto: el 100% que se mide arriba es el de la canción entera
                {distributable > 0 ? `, y a repartir quedan ${formatMoney(distributable)}` : ""}.
                {rows.some((row) => row.ownerRate != null)
                  ? " Con quien pactaste otra retención se le aplica la suya, marcada en su fila."
                  : ""}
              </p>
            )}
          </>
        )}
      </section>

    </>
  );
}

const StatusChip = ({ row }: { row: Row }) => {
  if (row.percentage == null) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-[14px] bg-white/[0.08] px-2.5 py-[5px] text-[10.5px] font-semibold text-white/70">
        Sin split
      </span>
    );
  }
  if (row.isOwnerRow) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-[14px] bg-[#FF5C00]/[0.16] px-2.5 py-[5px] text-[10.5px] font-semibold text-[#FF9A5C]">
        Es tu parte
      </span>
    );
  }
  if (row.pending > 0) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-[14px] bg-[#FF5C00]/[0.16] px-2.5 py-[5px] text-[10.5px] font-semibold text-[#FF8A3D]">
        <Clock3 className="h-[11px] w-[11px]" />
        Por pagar
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-[14px] bg-[#45D39A]/[0.12] px-2.5 py-[5px] text-[10.5px] font-semibold text-[#45D39A]">
      <CircleCheck className="h-[11px] w-[11px]" />
      Al día
    </span>
  );
};

const IconButton = ({
  children,
  label,
  accent,
  danger,
  disabled,
  onClick,
}: {
  children: ReactNode;
  label: string;
  accent?: boolean;
  /** Acción que retira algo: se tiñe de rojo solo al pasar por encima. */
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    title={label}
    aria-label={label}
    className={`grid h-[30px] w-[30px] place-items-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5C00]/70 disabled:opacity-40 ${
      accent
        ? "border-[#45D39A]/40 bg-[#45D39A]/[0.18] text-[#45D39A] hover:bg-[#45D39A]/[0.28]"
        : danger
          ? "border-transparent bg-white/[0.06] text-white/70 enabled:hover:border-[#E5484D]/30 enabled:hover:bg-[#E5484D]/[0.14] enabled:hover:text-[#FF8F92]"
          : "border-transparent bg-white/[0.06] text-white/70 enabled:hover:bg-white/[0.12] enabled:hover:text-white"
    }`}
  >
    {children}
  </button>
);

export type { Song };
