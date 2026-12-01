export type Direction = 'aller' | 'retour';

export interface TripPreview {
  code: string;
  name: string;
  destination: string | null;
  /** Dates au format YYYY-MM-DD */
  startsOn: string;
  endsOn: string;
}

export interface Person {
  id: string;
  name: string;
  /**
   * Format international (+33612345678), seulement si je peux le voir : celui
   * d'un chauffeur pour tout le voyage, celui d'un passager pour son chauffeur.
   */
  phone?: string | null;
}

export interface Leg {
  id: string;
  direction: Direction;
  /** ISO 8601 */
  departsAt: string;
  meetingPoint: string | null;
  passengers: Person[];
}

export interface Car {
  id: string;
  seats: number;
  driver: Person;
  legs: Leg[];
}

export interface TripState {
  trip: TripPreview;
  me: Person & { isOrganizer: boolean; phone: string | null };
  cars: Car[];
}

/** Voyage tel qu'affiché dans la page de gestion des voyages. */
export interface AdminTrip extends TripPreview {
  /** ISO 8601 */
  createdAt: string;
  participants: number;
  cars: number;
}

export interface AdminUser {
  name: string;
  email: string;
  phone: string | null;
  /** ISO 8601 */
  createdAt: string;
  /** Voyages rejoints ou créés. */
  trips: number;
  /** Voitures proposées. */
  cars: number;
  /** Notifications activées sur au moins un appareil. */
  push: boolean;
}

export interface NewTrip {
  name: string;
  destination: string;
  startsOn: string;
  endsOn: string;
}

export interface LegInput {
  direction: Direction;
  departsAt: string;
  meetingPoint: string | null;
}

export interface CarInput {
  carId: string | null;
  seats: number;
  legs: LegInput[];
}

/** Compte de la personne connectée. */
export interface Account {
  email: string;
  name: string;
  phone: string | null;
}

/** Connexion par email : nom demandé si le compte n'existe pas encore. */
export type LoginResult =
  | { status: 'needs_name' }
  | { status: 'ok'; token: string; account: Account }
  /** Adresse inconnue : un lien de vérification vient de partir (ou part dans la minute). */
  | { status: 'verification_sent'; request: string; email: string };

/** Clic sur le lien de vérification (#/verifier/<jeton>). */
export type EmailVerification =
  | { status: 'verified'; email: string; request: string; next: string | null }
  | { status: 'expired'; email: string; next: string | null }
  | { status: 'invalid' };

export type EmailVerificationStatus = 'pending' | 'verified' | 'expired';

/** Erreur métier affichable telle quelle à l'utilisateur. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'unauthenticated' // session inconnue ou fermée : il faut se reconnecter
      | 'forbidden'
      | 'unauthorized_email'
      | 'not_found'
      | 'invalid'
      | 'unknown',
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

/** Ce que la suppression du compte va changer, montré avant de confirmer. */
export interface AccountDeletionPreview {
  /** Voyages organisés transmis au participant arrivé le plus tôt. */
  transferred: { trip: string; to: string }[];
  /** Voyages organisés où la personne est seule : supprimés. */
  deletedTrips: string[];
  /** Ses voitures (dans les voyages qui restent) et les passagers qui perdent leur place. */
  cars: { trip: string; passengers: string[] }[];
  /** Ses places de passager, libérées. */
  seats: { trip: string; driver: string }[];
}

/** Voyage de « Mes voyages » : ceux auxquels participe le compte. */
export interface MyTrip {
  code: string;
  name: string;
  startsOn: string;
  endsOn: string;
  isOrganizer: boolean;
  isDriver: boolean;
  isPassenger: boolean;
  /** Au moins un trajet, et plus aucune place libre. */
  isFull: boolean;
}

/**
 * Accès aux données. Toutes les opérations liées à une personne prennent le
 * jeton de session de son compte (`token`), obtenu à la connexion.
 */
/** Abonnement push d'un appareil (PushSubscription.toJSON()). */
export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export interface Api {
  readonly mode: 'supabase' | 'demo';
  /** Le numéro (facultatif) n'est pris qu'à la création du compte. */
  /**
   * Connexion. Adresse inconnue : lien de vérification envoyé (si la vérification
   * est active), puis création du compte avec `request` une fois le lien cliqué.
   * `next` : page où reprendre après le clic sur le lien.
   */
  login(email: string, name?: string, phone?: string | null, request?: string | null, next?: string | null): Promise<LoginResult>;
  verifyEmail(token: string): Promise<EmailVerification>;
  emailVerificationStatus(request: string): Promise<EmailVerificationStatus>;
  /** Mode démo seulement : jeton du lien « envoyé », pour simuler le clic. */
  demoVerificationToken?(request: string): Promise<string | null>;
  me(token: string): Promise<Account>;
  /** Ajoute, change ou (null) retire le numéro du compte. */
  setPhone(token: string, phone: string | null): Promise<Account>;
  logout(token: string): Promise<void>;
  accountDeletionPreview(token: string): Promise<AccountDeletionPreview>;
  /** Supprime le compte, confirmé en retapant son email (casse et espaces ignorés). */
  deleteAccount(token: string, email: string): Promise<void>;
  createTrip(token: string, input: NewTrip): Promise<string>;
  getTripPreview(code: string): Promise<TripPreview | null>;
  joinTrip(token: string, code: string): Promise<void>;
  myTrips(token: string): Promise<MyTrip[]>;
  getTripState(token: string, code: string): Promise<TripState>;
  saveCar(token: string, code: string, input: CarInput): Promise<string>;
  deleteCar(token: string, code: string, carId: string): Promise<void>;
  /** Réservé à l'organisateur : supprime le voyage et tout ce qui s'y rattache. */
  deleteTrip(token: string, code: string): Promise<void>;
  takeSeat(token: string, code: string, legId: string): Promise<void>;
  leaveSeat(token: string, code: string, legId: string): Promise<void>;
  /** Envoie le récap de mes places dans ce voyage à l'adresse du compte (renvoyée). */
  emailTripRecap(token: string, code: string): Promise<{ email: string }>;
  /** Notifications push : clé publique VAPID (null en démo, ou si l'envoi n'est pas encore prêt). */
  pushPublicKey(): Promise<string | null>;
  /** Abonne cet appareil aux notifications du compte. */
  pushSubscribe(token: string, sub: PushSubscriptionInput): Promise<void>;
  pushUnsubscribe(token: string, endpoint: string): Promise<void>;
  /** Gestion des voyages (page #/x/<clé>) : clé de l'URL + adresse email autorisée. */
  adminListTrips(key: string, email: string): Promise<AdminTrip[]>;
  adminListUsers(key: string, email: string): Promise<AdminUser[]>;
  adminDeleteUser(key: string, email: string, userEmail: string): Promise<void>;
  /** Session vérifiée de l'administrateur (lien du pied de page de Mes voyages). */
  isAdmin(token: string): Promise<boolean>;
  adminSessionTrips(token: string): Promise<AdminTrip[]>;
  adminSessionUsers(token: string): Promise<AdminUser[]>;
  adminSessionDeleteTrip(token: string, code: string): Promise<void>;
  adminSessionDeleteUser(token: string, userEmail: string): Promise<void>;
  adminDeleteTrip(key: string, email: string, code: string): Promise<void>;
}
