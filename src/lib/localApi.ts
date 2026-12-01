import {
  ApiError,
  type Api,
  type CarInput,
  type Direction,
  type LoginResult,
  type NewTrip,
  type TripState,
} from './types';
import { storageKey } from './env';
import { parsePhone } from './phone';
import { DEMO_PEOPLE, DEMO_PHONES, ME, demoTrips } from './demoData';

/**
 * Implémentation de démonstration, utilisée quand Supabase n'est pas configuré.
 * Reproduit les règles des fonctions SQL (supabase/migrations) mais stocke tout
 * dans le navigateur : les données ne sont pas partagées entre appareils.
 */

interface DbTrip {
  id: string;
  code: string;
  name: string;
  destination: string | null;
  startsOn: string;
  endsOn: string;
  createdAt?: number;
}
interface DbAccount {
  id: string;
  email: string;
  name: string;
  phone?: string | null;
  /** Date d'inscription (ms) ; absente des anciennes bases démo. */
  createdAt?: number;
}
interface DbSession {
  token: string;
  accountId: string;
  /** Ouverte après le lien de vérification (accès à la gestion pour l'administrateur). */
  verified?: boolean;
}
interface DbParticipant {
  id: string;
  tripId: string;
  accountId: string;
  isOrganizer: boolean;
}
interface DbCar {
  id: string;
  tripId: string;
  driverId: string;
  seats: number;
  createdAt: number;
}
interface DbLeg {
  id: string;
  carId: string;
  direction: Direction;
  departsAt: string;
  meetingPoint: string | null;
}
interface DbBooking {
  legId: string;
  participantId: string;
  createdAt: number;
}
interface DbVerification {
  id: string;
  email: string;
  token: string;
  next: string | null;
  createdAt: number;
  expiresAt: number;
  verifiedAt?: number;
}
interface Db {
  /** Liens de vérification d'email (mode démo : le jeton est gardé pour simuler le clic). */
  verifications?: DbVerification[];
  accounts: DbAccount[];
  sessions: DbSession[];
  trips: DbTrip[];
  participants: DbParticipant[];
  cars: DbCar[];
  legs: DbLeg[];
  bookings: DbBooking[];
}

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const KEY = storageKey('demo-db');
const emptyDb = (): Db => ({ accounts: [], sessions: [], trips: [], participants: [], cars: [], legs: [], bookings: [] });

/** Page de gestion des voyages en mode démo : #/x/demo, avec l'adresse ci-dessous. */
export const DEMO_ADMIN_KEY = 'demo';
export const DEMO_ADMIN_EMAIL = 'demo@example.com';

export function createLocalApi(
  store: KeyValueStore,
  newId: () => string = () => crypto.randomUUID(),
  options: {
    seedDemo?: boolean;
    /** Vérification de l'email des nouvelles adresses (comme la base quand elle est activée). */
    emailVerification?: boolean;
  } = {},
): Api {
  // Horodatage strictement croissant, pour garder l'ordre des réservations.
  let last = 0;
  const now = () => (last = Math.max(Date.now(), last + 1));

  function load(): Db {
    const raw = store.getItem(KEY);
    const db = raw ? (JSON.parse(raw) as Db) : emptyDb();
    // Ancienne base démo sans comptes : on repart de zéro, comme en production.
    if (!db.accounts) return emptyDb();
    // Base démo plus ancienne : les personnes de démo prennent leurs nom et numéro actuels.
    if (options.seedDemo) {
      for (const a of db.accounts) {
        const key = a.email.replace(/@example\.com$/, '');
        if (!(key in DEMO_PEOPLE)) continue;
        a.name = DEMO_PEOPLE[key];
        if (a.phone === undefined) a.phone = DEMO_PHONES[key] ?? null;
      }
    }
    return db;
  }
  function save(db: Db) {
    store.setItem(KEY, JSON.stringify(db));
  }
  function account(db: Db, token: string): DbAccount {
    const session = db.sessions.find((s) => s.token === token);
    const found = session && db.accounts.find((a) => a.id === session.accountId);
    if (!found) throw new ApiError('Session expirée, reconnecte-toi', 'unauthenticated');
    return found;
  }
  function participant(db: Db, token: string, code: string): DbParticipant {
    const me = account(db, token);
    const trip = db.trips.find((t) => t.code === code);
    if (!trip) throw new ApiError('Voyage introuvable', 'not_found');
    const p = db.participants.find((x) => x.tripId === trip.id && x.accountId === me.id);
    if (!p) throw new ApiError('Tu ne participes pas à ce voyage', 'forbidden');
    return p;
  }
  const accountOf = (db: Db, participantId: string) => {
    const p = db.participants.find((x) => x.id === participantId)!;
    return db.accounts.find((a) => a.id === p.accountId)!;
  };
  const nameOf = (db: Db, participantId: string) => accountOf(db, participantId).name;
  const phoneOf = (db: Db, participantId: string) => accountOf(db, participantId).phone ?? null;
  const toAccount = (a: DbAccount) => ({ email: a.email, name: a.name, phone: a.phone ?? null });
  // Comme la fonction SQL _phone : format international, null si vide.
  function checkPhone(input: string | null | undefined): string | null {
    const phone = parsePhone(input ?? '');
    if (phone === undefined) throw new ApiError('Numéro de téléphone invalide', 'invalid');
    return phone;
  }
  // Comme _delete_account : voyages organisés transmis au participant arrivé le plus tôt
  // (ou supprimés s'il n'y en a pas), puis voitures, places, participations et sessions.
  function removeAccount(db: Db, acc: DbAccount) {
    const mine = db.participants.filter((p) => p.accountId === acc.id);
    for (const p of mine.filter((x) => x.isOrganizer)) {
      const heir = db.participants.find((o) => o.tripId === p.tripId && o.id !== p.id);
      if (heir) heir.isOrganizer = true;
      else removeTrip(db, p.tripId);
    }
    const ids = new Set(mine.map((p) => p.id));
    const carIds = new Set(db.cars.filter((c) => ids.has(c.driverId)).map((c) => c.id));
    const legIds = new Set(db.legs.filter((l) => carIds.has(l.carId)).map((l) => l.id));
    db.cars = db.cars.filter((c) => !carIds.has(c.id));
    db.legs = db.legs.filter((l) => !legIds.has(l.id));
    db.bookings = db.bookings.filter((b) => !legIds.has(b.legId) && !ids.has(b.participantId));
    db.participants = db.participants.filter((p) => !ids.has(p.id));
    db.sessions = db.sessions.filter((s) => s.accountId !== acc.id);
    db.accounts = db.accounts.filter((a) => a.id !== acc.id);
  }
  const isDemoAdmin = (email: string) => email.trim().toLowerCase() === DEMO_ADMIN_EMAIL;
  // Comme is_admin : session ouverte après le lien de vérification, adresse administrateur.
  function adminSession(db: Db, token: string): boolean {
    const session = db.sessions.find((s) => s.token === token);
    const acc = session && db.accounts.find((a) => a.id === session.accountId);
    return !!(session?.verified && acc && isDemoAdmin(acc.email));
  }
  function requireAdminSession(db: Db, token: string) {
    if (!adminSession(db, token)) throw new ApiError('Accès refusé', 'forbidden');
  }
  function requireAdmin(key: string, email: string) {
    if (key !== DEMO_ADMIN_KEY) throw new ApiError('Accès refusé', 'forbidden');
    if (!isDemoAdmin(email)) {
      throw new ApiError('Adresse email non autorisée', 'unauthorized_email');
    }
  }
  // Voyages de démonstration (environnement de test) : la personne connectée y
  // prend la place de « moi ».
  function seed(db: Db, meId: string) {
    const accountIds: Record<string, string> = { [ME]: meId };
    for (const [key, name] of Object.entries(DEMO_PEOPLE)) {
      const email = `${key}@example.com`;
      let a = db.accounts.find((x) => x.email === email);
      if (!a) {
        a = { id: newId(), email, name, phone: DEMO_PHONES[key] ?? null, createdAt: now() };
        db.accounts.push(a);
      }
      accountIds[key] = a.id;
    }
    for (const t of demoTrips()) {
      const { name, destination, startsOn, endsOn } = t;
      const trip = { id: newId(), code: newId().replace(/-/g, '').slice(0, 16), name, destination, startsOn, endsOn, createdAt: now() };
      db.trips.push(trip);
      const pid: Record<string, string> = {};
      for (const who of t.people) {
        pid[who] = newId();
        db.participants.push({ id: pid[who], tripId: trip.id, accountId: accountIds[who], isOrganizer: who === t.organizer });
      }
      for (const c of t.cars) {
        const car = { id: newId(), tripId: trip.id, driverId: pid[c.driver], seats: c.seats, createdAt: now() };
        db.cars.push(car);
        for (const [direction, leg] of Object.entries(c.legs)) {
          const l = {
            id: newId(),
            carId: car.id,
            direction: direction as Direction,
            departsAt: leg.at,
            meetingPoint: leg.rdv ?? null,
          };
          db.legs.push(l);
          for (const who of leg.passengers) db.bookings.push({ legId: l.id, participantId: pid[who], createdAt: now() });
        }
      }
    }
  }
  // Au moins un trajet, et plus aucune place libre (comme my_trips en SQL).
  function isFull(db: Db, tripId: string): boolean {
    const cars = db.cars.filter((c) => c.tripId === tripId);
    const legs = db.legs.filter((l) => cars.some((c) => c.id === l.carId));
    return (
      legs.length > 0 &&
      legs.every((l) => db.bookings.filter((b) => b.legId === l.id).length >= cars.find((c) => c.id === l.carId)!.seats)
    );
  }
  // Voyage et tout ce qui s'y rattache (comme la cascade SQL).
  function removeTrip(db: Db, tripId: string) {
    const carIds = new Set(db.cars.filter((c) => c.tripId === tripId).map((c) => c.id));
    const legIds = new Set(db.legs.filter((l) => carIds.has(l.carId)).map((l) => l.id));
    db.trips = db.trips.filter((t) => t.id !== tripId);
    db.participants = db.participants.filter((p) => p.tripId !== tripId);
    db.cars = db.cars.filter((c) => !carIds.has(c.id));
    db.legs = db.legs.filter((l) => !legIds.has(l.id));
    db.bookings = db.bookings.filter((b) => !legIds.has(b.legId));
  }
  // Petite latence pour que l'appli se comporte comme avec un vrai serveur.
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  return {
    mode: 'demo',

    async login(email, name, phone, request, next) {
      await tick();
      const db = load();
      let found = db.accounts.find((a) => a.email.toLowerCase() === email.trim().toLowerCase());
      // Comme la fonction SQL login : lien de vérification pour une adresse inconnue,
      // et à chaque connexion pour l'adresse administrateur.
      const same = (v: DbVerification) => v.email.toLowerCase() === email.trim().toLowerCase();
      const list = (db.verifications ??= []);
      const proof = list.find((v) => v.id === request && same(v) && v.verifiedAt && v.expiresAt > Date.now());
      const sendLink = (): LoginResult => {
        const recent = list.find((v) => same(v) && !v.verifiedAt && v.expiresAt > Date.now() && Date.now() - v.createdAt < 60_000);
        if (recent) return { status: 'verification_sent', request: recent.id, email: recent.email };
        const v: DbVerification = {
          id: newId(),
          email: email.trim(),
          token: newId().replace(/-/g, ''),
          next: next?.startsWith('/') && !next.startsWith('//') ? next : null,
          createdAt: Date.now(),
          expiresAt: Date.now() + 24 * 3600_000,
        };
        list.push(v);
        save(db);
        return { status: 'verification_sent', request: v.id, email: v.email };
      };
      if (found && options.emailVerification && !proof && isDemoAdmin(found.email)) return sendLink();
      if (!found) {
        if (options.emailVerification && !proof) return sendLink();
        if (!name?.trim()) return { status: 'needs_name' };
        found = { id: newId(), email: email.trim(), name: name.trim(), phone: checkPhone(phone), createdAt: now() };
        db.accounts.push(found);
        // Environnement de test : chaque nouveau compte a ses voyages de démo.
        if (options.seedDemo) seed(db, found.id);
      }
      const token = newId();
      db.sessions.push({ token, accountId: found.id, verified: !!proof });
      save(db);
      return { status: 'ok', token, account: toAccount(found) };
    },

    async verifyEmail(token) {
      await tick();
      const db = load();
      const v = db.verifications?.find((x) => x.token === token);
      if (!v) return { status: 'invalid' };
      if (v.expiresAt <= Date.now()) return { status: 'expired', email: v.email, next: v.next };
      v.verifiedAt ??= Date.now();
      save(db);
      return { status: 'verified', email: v.email, request: v.id, next: v.next };
    },

    async emailVerificationStatus(request) {
      await tick();
      const v = load().verifications?.find((x) => x.id === request);
      if (!v || v.expiresAt <= Date.now()) return 'expired';
      return v.verifiedAt ? 'verified' : 'pending';
    },

    async demoVerificationToken(request) {
      await tick();
      return load().verifications?.find((x) => x.id === request)?.token ?? null;
    },

    async me(token) {
      await tick();
      return toAccount(account(load(), token));
    },

    async setPhone(token, phone) {
      await tick();
      const db = load();
      const me = account(db, token);
      me.phone = checkPhone(phone);
      save(db);
      return toAccount(me);
    },

    async logout(token) {
      await tick();
      const db = load();
      db.sessions = db.sessions.filter((s) => s.token !== token);
      save(db);
    },

    // Comme les fonctions SQL account_deletion_preview et delete_account.
    async accountDeletionPreview(token) {
      await tick();
      const db = load();
      const me = account(db, token);
      const mine = db.participants.filter((p) => p.accountId === me.id);
      const tripOf = (id: string) => db.trips.find((t) => t.id === id)!;
      const byDate = (a: DbTrip, b: DbTrip) => a.startsOn.localeCompare(b.startsOn) || a.name.localeCompare(b.name);
      const others = (p: DbParticipant) => db.participants.filter((o) => o.tripId === p.tripId && o.id !== p.id);
      const organized = mine.filter((p) => p.isOrganizer).sort((a, b) => byDate(tripOf(a.tripId), tripOf(b.tripId)));
      const cars = db.cars
        .filter((c) => mine.some((p) => p.id === c.driverId && others(p).length > 0))
        .sort((a, b) => byDate(tripOf(a.tripId), tripOf(b.tripId)));
      const seats = new Map<string, { trip: string; driver: string }>();
      for (const p of mine) {
        for (const b of db.bookings.filter((x) => x.participantId === p.id)) {
          const car = db.cars.find((c) => c.id === db.legs.find((l) => l.id === b.legId)!.carId)!;
          seats.set(car.id, { trip: tripOf(car.tripId).name, driver: nameOf(db, car.driverId) });
        }
      }
      return {
        transferred: organized
          .filter((p) => others(p).length > 0)
          .map((p) => ({ trip: tripOf(p.tripId).name, to: nameOf(db, others(p)[0].id) })),
        deletedTrips: organized.filter((p) => others(p).length === 0).map((p) => tripOf(p.tripId).name),
        cars: cars.map((c) => {
          const legIds = new Set(db.legs.filter((l) => l.carId === c.id).map((l) => l.id));
          const names = db.bookings.filter((b) => legIds.has(b.legId)).map((b) => nameOf(db, b.participantId));
          return { trip: tripOf(c.tripId).name, passengers: [...new Set(names)].sort((a, b) => a.localeCompare(b)) };
        }),
        seats: [...seats.values()],
      };
    },

    async deleteAccount(token, email) {
      await tick();
      const db = load();
      const me = account(db, token);
      if (email.trim().toLowerCase() !== me.email.trim().toLowerCase()) {
        throw new ApiError("Cet email n'est pas celui du compte", 'invalid');
      }
      removeAccount(db, me);
      save(db);
    },

    async createTrip(token, t: NewTrip) {
      await tick();
      const db = load();
      const me = account(db, token);
      const trip: DbTrip = {
        id: newId(),
        code: newId().replace(/-/g, '').slice(0, 16),
        name: t.name.trim(),
        destination: t.destination.trim() || null,
        startsOn: t.startsOn,
        endsOn: t.endsOn,
        createdAt: now(),
      };
      if (!trip.name) throw new ApiError('Le nom du voyage est obligatoire', 'invalid');
      if (trip.endsOn < trip.startsOn) throw new ApiError('La date de retour est avant le départ', 'invalid');
      db.trips.push(trip);
      db.participants.push({ id: newId(), tripId: trip.id, accountId: me.id, isOrganizer: true });
      save(db);
      return trip.code;
    },

    async getTripPreview(code) {
      await tick();
      const trip = load().trips.find((t) => t.code === code);
      if (!trip) return null;
      const { code: c, name, destination, startsOn, endsOn } = trip;
      return { code: c, name, destination, startsOn, endsOn };
    },

    async joinTrip(token, code) {
      await tick();
      const db = load();
      const me = account(db, token);
      const trip = db.trips.find((t) => t.code === code);
      if (!trip) throw new ApiError('Voyage introuvable', 'not_found');
      if (!db.participants.some((p) => p.tripId === trip.id && p.accountId === me.id)) {
        db.participants.push({ id: newId(), tripId: trip.id, accountId: me.id, isOrganizer: false });
        save(db);
      }
    },

    async myTrips(token) {
      await tick();
      const db = load();
      const me = account(db, token);
      return db.participants
        .filter((p) => p.accountId === me.id)
        .map((p) => {
          const t = db.trips.find((x) => x.id === p.tripId)!;
          return {
            code: t.code,
            name: t.name,
            startsOn: t.startsOn,
            endsOn: t.endsOn,
            isOrganizer: p.isOrganizer,
            isDriver: db.cars.some((c) => c.driverId === p.id),
            isPassenger: db.bookings.some((b) => b.participantId === p.id),
            isFull: isFull(db, t.id),
          };
        })
        .sort((a, b) => a.startsOn.localeCompare(b.startsOn) || a.name.localeCompare(b.name));
    },

    async getTripState(token, code): Promise<TripState> {
      await tick();
      const db = load();
      const me = participant(db, token, code);
      const trip = db.trips.find((t) => t.id === me.tripId)!;
      return {
        trip: { code: trip.code, name: trip.name, destination: trip.destination, startsOn: trip.startsOn, endsOn: trip.endsOn },
        me: { id: me.id, name: nameOf(db, me.id), isOrganizer: me.isOrganizer, phone: phoneOf(db, me.id) },
        cars: db.cars
          .filter((c) => c.tripId === trip.id)
          .sort((a, b) => a.createdAt - b.createdAt)
          .map((c) => ({
            id: c.id,
            seats: c.seats,
            driver: { id: c.driverId, name: nameOf(db, c.driverId), phone: phoneOf(db, c.driverId) },
            legs: db.legs
              .filter((l) => l.carId === c.id)
              .sort((a, b) => a.direction.localeCompare(b.direction))
              .map((l) => ({
                id: l.id,
                direction: l.direction,
                departsAt: l.departsAt,
                meetingPoint: l.meetingPoint,
                passengers: db.bookings
                  .filter((b) => b.legId === l.id)
                  .sort((a, b) => a.createdAt - b.createdAt)
                  .map((b) => ({
                    id: b.participantId,
                    name: nameOf(db, b.participantId),
                    // Numéro d'un passager : pour son chauffeur seulement.
                    phone: c.driverId === me.id ? phoneOf(db, b.participantId) : null,
                  })),
              })),
          })),
      };
    },

    async saveCar(token, code, input: CarInput) {
      await tick();
      const db = load();
      const me = participant(db, token, code);
      if (input.legs.length === 0) throw new ApiError('Indique au moins un trajet', 'invalid');
      if (input.seats < 1 || input.seats > 6) throw new ApiError('Entre 1 et 6 places', 'invalid');

      let car: DbCar | undefined;
      if (input.carId) {
        car = db.cars.find((c) => c.id === input.carId && c.driverId === me.id);
        if (!car) throw new ApiError('Accès refusé', 'forbidden');
        car.seats = input.seats;
      } else {
        if (db.cars.some((c) => c.driverId === me.id)) throw new ApiError('Tu as déjà une voiture', 'invalid');
        if (db.bookings.some((b) => b.participantId === me.id)) {
          throw new ApiError('Tu as une place de passager : libère-la pour ajouter ta voiture', 'invalid');
        }
        car = { id: newId(), tripId: me.tripId, driverId: me.id, seats: input.seats, createdAt: now() };
        db.cars.push(car);
      }
      const carId = car.id;

      // Un conducteur n'est jamais passager : ses places sont libérées.
      db.bookings = db.bookings.filter((b) => b.participantId !== me.id);
      for (const leg of input.legs) {
        const existing = db.legs.find((l) => l.carId === carId && l.direction === leg.direction);
        const meetingPoint = leg.meetingPoint?.trim() || null;
        if (existing) Object.assign(existing, { departsAt: leg.departsAt, meetingPoint });
        else db.legs.push({ id: newId(), carId, direction: leg.direction, departsAt: leg.departsAt, meetingPoint });
      }
      const kept = new Set(input.legs.map((l) => l.direction));
      db.legs = db.legs.filter((l) => l.carId !== carId || kept.has(l.direction));
      const legIds = new Set(db.legs.map((l) => l.id));
      db.bookings = db.bookings.filter((b) => legIds.has(b.legId));

      // Places réduites : les dernières réservations sautent.
      for (const leg of db.legs.filter((l) => l.carId === carId)) {
        const onLeg = db.bookings.filter((b) => b.legId === leg.id).sort((a, b) => a.createdAt - b.createdAt);
        const dropped = new Set(onLeg.slice(car.seats));
        db.bookings = db.bookings.filter((b) => !dropped.has(b));
      }
      save(db);
      return carId;
    },

    async deleteCar(token, code, carId) {
      await tick();
      const db = load();
      const me = participant(db, token, code);
      if (!db.cars.some((c) => c.id === carId && c.driverId === me.id)) throw new ApiError('Accès refusé', 'forbidden');
      const legIds = new Set(db.legs.filter((l) => l.carId === carId).map((l) => l.id));
      db.cars = db.cars.filter((c) => c.id !== carId);
      db.legs = db.legs.filter((l) => !legIds.has(l.id));
      db.bookings = db.bookings.filter((b) => !legIds.has(b.legId));
      save(db);
    },

    async deleteTrip(token, code) {
      await tick();
      const db = load();
      const me = participant(db, token, code);
      if (!me.isOrganizer) throw new ApiError("Seul l'organisateur peut supprimer ce voyage", 'forbidden');
      removeTrip(db, me.tripId);
      save(db);
    },

    // En démo, pas de vrai envoi : l'appli affiche une notification d'exemple sur l'appareil.
    async pushPublicKey() {
      return null;
    },
    async pushSubscribe(token) {
      await tick();
      account(load(), token);
    },
    async pushUnsubscribe(token) {
      await tick();
      account(load(), token);
    },

    // Comme la fonction SQL email_trip_recap ; en démo, aucun email ne part.
    async emailTripRecap(token, code) {
      await tick();
      const db = load();
      const me = participant(db, token, code);
      if (!db.bookings.some((b) => b.participantId === me.id)) {
        throw new ApiError("Tu n'as pas de place dans ce voyage", 'invalid');
      }
      return { email: account(db, token).email };
    },

    async takeSeat(token, code, legId) {
      await tick();
      const db = load();
      const me = participant(db, token, code);
      const leg = db.legs.find((l) => l.id === legId);
      const car = leg && db.cars.find((c) => c.id === leg.carId);
      if (!leg || !car || car.tripId !== me.tripId) throw new ApiError('Trajet introuvable', 'not_found');
      if (car.driverId === me.id) throw new ApiError('Tu conduis cette voiture', 'invalid');
      if (db.cars.some((c) => c.driverId === me.id)) {
        throw new ApiError('Tu conduis une voiture : tu ne peux pas être passager', 'invalid');
      }

      const bookedElsewhere = db.bookings.some(
        (b) =>
          b.participantId === me.id &&
          b.legId !== leg.id &&
          db.legs.find((l) => l.id === b.legId)?.direction === leg.direction,
      );
      if (bookedElsewhere) {
        throw new ApiError(`Tu as déjà une place ${leg.direction === 'aller' ? "à l'aller" : 'au retour'}`, 'invalid');
      }
      const others = db.bookings.filter((b) => b.legId === leg.id && b.participantId !== me.id);
      if (others.length >= car.seats) throw new ApiError('Plus de place disponible', 'invalid');
      if (!db.bookings.some((b) => b.legId === leg.id && b.participantId === me.id)) {
        db.bookings.push({ legId: leg.id, participantId: me.id, createdAt: now() });
      }
      save(db);
    },

    async leaveSeat(token, code, legId) {
      await tick();
      const db = load();
      const me = participant(db, token, code);
      db.bookings = db.bookings.filter((b) => !(b.legId === legId && b.participantId === me.id));
      save(db);
    },

    async adminListTrips(key, email) {
      await tick();
      requireAdmin(key, email);
      const db = load();
      return [...db.trips]
        .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
        .map((t) => ({
          code: t.code,
          name: t.name,
          destination: t.destination,
          startsOn: t.startsOn,
          endsOn: t.endsOn,
          createdAt: new Date(t.createdAt ?? 0).toISOString(),
          participants: db.participants.filter((p) => p.tripId === t.id).length,
          cars: db.cars.filter((c) => c.tripId === t.id).length,
        }));
    },

    async adminListUsers(key, email) {
      await tick();
      requireAdmin(key, email);
      const db = load();
      return [...db.accounts]
        .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
        .map((a) => {
          const mine = db.participants.filter((p) => p.accountId === a.id);
          return {
            name: a.name,
            email: a.email,
            phone: a.phone ?? null,
            createdAt: new Date(a.createdAt ?? 0).toISOString(),
            trips: mine.length,
            cars: db.cars.filter((c) => mine.some((p) => p.id === c.driverId)).length,
            push: false,
          };
        });
    },

    async adminDeleteUser(key, email, userEmail) {
      await tick();
      requireAdmin(key, email);
      const db = load();
      const acc = db.accounts.find((a) => a.email.toLowerCase() === userEmail.trim().toLowerCase());
      if (!acc) throw new ApiError('Utilisateur introuvable', 'not_found');
      removeAccount(db, acc);
      save(db);
    },

    async isAdmin(token) {
      await tick();
      return adminSession(load(), token);
    },

    async adminSessionTrips(token) {
      requireAdminSession(load(), token);
      return this.adminListTrips(DEMO_ADMIN_KEY, DEMO_ADMIN_EMAIL);
    },

    async adminSessionUsers(token) {
      requireAdminSession(load(), token);
      return this.adminListUsers(DEMO_ADMIN_KEY, DEMO_ADMIN_EMAIL);
    },

    async adminSessionDeleteTrip(token, code) {
      requireAdminSession(load(), token);
      return this.adminDeleteTrip(DEMO_ADMIN_KEY, DEMO_ADMIN_EMAIL, code);
    },

    async adminSessionDeleteUser(token, userEmail) {
      requireAdminSession(load(), token);
      return this.adminDeleteUser(DEMO_ADMIN_KEY, DEMO_ADMIN_EMAIL, userEmail);
    },

    async adminDeleteTrip(key, email, code) {
      await tick();
      requireAdmin(key, email);
      const db = load();
      const trip = db.trips.find((t) => t.code === code);
      if (!trip) throw new ApiError('Voyage introuvable', 'not_found');
      removeTrip(db, trip.id);
      save(db);
    },
  };
}

export function memoryStore(): KeyValueStore {
  const data = new Map<string, string>();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
  };
}
