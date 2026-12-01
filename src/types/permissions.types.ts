export type PermissionResourceType = "song" | "album" | "label" | "customLabel" | "all";

export type GranteeRole = "collaborator" | "label";

/** Lo que el owner concede sobre un recurso. Los cuatro últimos solo aplican a labels. */
export interface PermissionGrants {
  viewIncome: boolean;
  viewStreams: boolean;
  viewCollaborators: boolean;
  viewDocuments: boolean;
  canEditSplits: boolean;
  canInviteCollaborators: boolean;
  canManagePermissions: boolean;
  canViewOwnerData: boolean;
}

export type PermissionGrantKey = keyof PermissionGrants;

/** Rol del usuario autenticado sobre UNA canción (no es un rol global). */
export type ViewerRole = "owner" | "label" | "collaborator";

/** Campo `viewer` que devuelve GET /songs/:id y por ISRC. */
export interface SongViewer {
  role: ViewerRole;
  /** true cuando es owner: se ve todo. */
  full: boolean;
  grants: Partial<PermissionGrants>;
}

export interface PermissionGrantee {
  userId: string;
  name: string;
  email: string;
  role: GranteeRole;
  grants: PermissionGrants;
  /** Claves fijadas explícitamente en este nivel; las omitidas son heredadas. */
  explicit?: Partial<PermissionGrants>;
}

export type PermissionRequestStatus = "pending" | "approved" | "rejected";

export interface PermissionRequest {
  _id: string;
  id?: string;
  resourceType: PermissionResourceType;
  resourceId: string;
  resourceTitle?: string;
  requesterId?: string | { _id?: string; name?: string; email?: string };
  requesterName?: string;
  requesterEmail?: string;
  ownerId?: string | { _id?: string; name?: string; email?: string };
  requestedGrants: PermissionGrantKey[];
  message?: string;
  status: PermissionRequestStatus;
  read?: boolean;
  ownerRead?: boolean;
  requesterRead?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreatePermissionRequestPayload {
  resourceType: PermissionResourceType;
  resourceId: string;
  requestedGrants: PermissionGrantKey[];
  message?: string;
  /** Obligatorio si resourceType="all" y el label tiene varios owners. */
  ownerId?: string;
}

export interface PermissionRequestsListResponse {
  requests: PermissionRequest[];
  unreadCount: number;
}
