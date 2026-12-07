import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import mail from '../assets/figma/mail.svg';
import { BrandHeader } from '../components/BrandHeader';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { TextField } from '../components/TextField';
import { Toast } from '../components/Toast';
import { useApi } from '../lib/api';
import { useAuth } from '../lib/auth';
import { storageKey } from '../lib/env';
import { formatTripDates, isEmail } from '../lib/format';
import { AUTH_TITLE, useDocumentTitle } from '../lib/useDocumentTitle';
import { formatPhone } from '../lib/phone';
import { ApiError, type AdminTrip, type AdminUser } from '../lib/types';
import { NotFoundPage } from './NotFoundPage';
import { Loading } from '../components/Delight';

const createdFormat = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;
type LoadResult = 'ok' | 'unauthorized' | 'error';

// Adresse mémorisée dans ce navigateur pour ne pas la ressaisir.
const EMAIL_KEY = storageKey('admin-email');
function readEmail(): string {
  try {
    return localStorage.getItem(EMAIL_KEY) ?? '';
  } catch {
    return '';
  }
}
function writeEmail(email: string | null) {
  try {
    if (email) localStorage.setItem(EMAIL_KEY, email);
    else localStorage.removeItem(EMAIL_KEY);
  } catch {
    // Stockage indisponible : il faudra ressaisir l'adresse.
  }
}

/**
 * Liste de tous les voyages, avec ouverture et suppression, puis des utilisateurs.
 * Servie à l'URL #/x/<clé> : sans la bonne clé, on voit « Lien introuvable ».
 * Avec la bonne clé, il faut aussi saisir l'adresse email autorisée, vérifiée
 * par la base à chaque appel.
 * Avec `session` (#/admin, lien du pied de page de Mes voyages) : ni clé ni
 * email, la base vérifie que la session est celle de l'administrateur, ouverte
 * après le lien de vérification.
 */
export function TripsAdminPage({ session = false }: { session?: boolean }) {
  const { key = '' } = useParams();
  const api = useApi();
  const { auth } = useAuth();
  const token = auth.status === 'connected' ? auth.token : null;
  const [email, setEmail] = useState<string | null>(null);
  const [trips, setTrips] = useState<AdminTrip[] | null>(null);
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyCode, setBusyCode] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<AdminTrip | null>(null);
  const [confirmingUser, setConfirmingUser] = useState<AdminUser | null>(null);
  const [busyUser, setBusyUser] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const hideToast = useCallback(() => setToast(null), []);

  const load = useCallback(
    async (candidate: string): Promise<LoadResult> => {
      try {
        const [allTrips, allUsers] = session
          ? await Promise.all([api.adminSessionTrips(token!), api.adminSessionUsers(token!)])
          : await Promise.all([api.adminListTrips(key, candidate), api.adminListUsers(key, candidate)]);
        setTrips(allTrips);
        setUsers(allUsers);
        if (!session) {
          setEmail(candidate);
          writeEmail(candidate);
        }
        setError(null);
        return 'ok';
      } catch (err) {
        if (err instanceof ApiError && err.code === 'forbidden') {
          setForbidden(true);
          return 'error';
        }
        if (err instanceof ApiError && err.code === 'unauthorized_email') {
          setEmail(null);
          writeEmail(null);
          return 'unauthorized';
        }
        setError(err instanceof Error ? err.message : 'Une erreur est survenue');
        return 'error';
      }
    },
    [api, key, session, token],
  );

  // Au chargement : la clé est vérifiée en premier (mauvaise clé → « Lien
  // introuvable »), puis l'adresse mémorisée si elle existe.
  const [checked, setChecked] = useState(false);
  useEffect(() => {
    if (session && auth.status === 'loading') return;
    if (session && !token) {
      setForbidden(true);
      return;
    }
    void load(session ? '' : readEmail()).then(() => setChecked(true));
  }, [load, session, auth.status, token]);

  if (forbidden) return <NotFoundPage />;
  if (!checked) return <Loading />;
  if (!session && !email) return <EmailLogin onSubmit={load} />;

  async function remove(trip: AdminTrip) {
    setBusyCode(trip.code);
    try {
      if (session) await api.adminSessionDeleteTrip(token!, trip.code);
      else await api.adminDeleteTrip(key, email!, trip.code);
      setToast(`« ${trip.name} » supprimé`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Une erreur est survenue');
    } finally {
      setConfirming(null);
      setBusyCode(null);
      await load(email ?? '');
    }
  }

  async function removeUser(u: AdminUser) {
    setBusyUser(u.email);
    try {
      if (session) await api.adminSessionDeleteUser(token!, u.email);
      else await api.adminDeleteUser(key, email!, u.email);
      setToast(`Compte de ${u.name} supprimé`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Une erreur est survenue');
    } finally {
      setConfirmingUser(null);
      setBusyUser(null);
      await load(email ?? '');
    }
  }

  return (
    <>
      <BrandHeader />
      <div className="page-title">
        <h1 className="display-small">Voyages</h1>
        {trips && <p className="body-medium">{plural(trips.length, 'voyage')}</p>}
      </div>
      <main className="admin-list">
        <Link className="btn btn--primary" to="/voyages?creer=1">
          Créer un voyage
        </Link>
        {error && (
          <p className="banner banner--error" role="alert">
            {error}
          </p>
        )}
        {!trips && !error && <Loading />}
        {trips?.length === 0 && <p className="body-large empty">Aucun voyage pour l'instant.</p>}
        {trips && trips.length > 0 && (
          <div className="admin-table-wrap">
            <table className="admin-table body-medium">
              <thead>
                <tr>
                  <th scope="col">Voyage</th>
                  <th scope="col">Dates</th>
                  <th scope="col">Destination</th>
                  <th scope="col" className="admin-table__num">
                    Participants
                  </th>
                  <th scope="col" className="admin-table__num">
                    Voitures
                  </th>
                  <th scope="col">Créé le</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {trips.map((trip) => (
                  <tr key={trip.code} aria-label={trip.name}>
                    <th scope="row" className="admin-table__name">
                      {trip.name}
                    </th>
                    <td>{formatTripDates(trip.startsOn, trip.endsOn)}</td>
                    <td className="admin-table__wrap">{trip.destination || '—'}</td>
                    <td className="admin-table__num">{trip.participants}</td>
                    <td className="admin-table__num">{trip.cars}</td>
                    <td>{createdFormat.format(new Date(trip.createdAt))}</td>
                    <td>
                      <div className="admin-table__actions">
                        <Link className="btn btn--outline" to={`/j/${trip.code}`}>
                          Ouvrir
                        </Link>
                        <button
                          type="button"
                          className="btn btn--danger"
                          onClick={() => setConfirming(trip)}
                          disabled={busyCode === trip.code}
                        >
                          Supprimer
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {users && (
          <section className="admin-users" aria-labelledby="admin-users-title">
            <div className="admin-users__title">
              <h2 id="admin-users-title" className="display-small">
                Utilisateurs
              </h2>
              <p className="body-medium">{plural(users.length, 'utilisateur')}</p>
            </div>
            {users.map((u) => (
              <article key={u.email} className="admin-trip" aria-label={u.name}>
                <div className="admin-trip__infos">
                  <h3 className="title-large">{u.name}</h3>
                  <p className="body-medium">{u.email}</p>
                  {u.phone && <p className="body-medium">{formatPhone(u.phone)}</p>}
                  <p className="body-medium">
                    {plural(u.trips, 'voyage')} · {plural(u.cars, 'voiture')}
                    {u.push && ' · notifications activées'} · inscrit·e le {createdFormat.format(new Date(u.createdAt))}
                  </p>
                </div>
                <div className="admin-trip__actions">
                  <button
                    type="button"
                    className="btn btn--danger"
                    onClick={() => setConfirmingUser(u)}
                    disabled={busyUser === u.email}
                  >
                    Supprimer
                  </button>
                </div>
              </article>
            ))}
          </section>
        )}
      </main>
      {session ? (
        <footer className="trip-footer body-medium">
          <Link className="link-btn" to="/voyages">
            Retour à Mes voyages
          </Link>
        </footer>
      ) : (
        <footer className="trip-footer body-medium">
          <span>
            Connecté·e avec <strong>{email}</strong>
          </span>
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              writeEmail(null);
              setEmail(null);
              setTrips(null);
              setUsers(null);
            }}
          >
            Se déconnecter
          </button>
        </footer>
      )}
      {confirming && (
        <ConfirmDialog title={`Supprimer « ${confirming.name} » ?`} onConfirm={() => remove(confirming)} onCancel={() => setConfirming(null)}>
          <ul className="confirm__list">
            <li>👥 {plural(confirming.participants, 'participant')}</li>
            <li>🚗 {plural(confirming.cars, 'voiture')}</li>
          </ul>
          <p>Toutes ses données seront effacées et son lien d'invitation ne marchera plus. Cette action est irréversible.</p>
        </ConfirmDialog>
      )}
      {confirmingUser && (
        <ConfirmDialog
          title={`Supprimer le compte de ${confirmingUser.name}\u00a0?`}
          onConfirm={() => removeUser(confirmingUser)}
          onCancel={() => setConfirmingUser(null)}
        >
          <ul className="confirm__list">
            <li>✉️ {confirmingUser.email}</li>
            <li>🧳 {plural(confirmingUser.trips, 'voyage')}</li>
            <li>🚗 {plural(confirmingUser.cars, 'voiture')}</li>
          </ul>
          <p>
            Les voyages organisés par {confirmingUser.name} passent au participant arrivé le plus tôt ; un voyage où{' '}
            {confirmingUser.name} est seul·e est supprimé. Ses voitures et ses places sont retirées. Cette action est
            irréversible.
          </p>
        </ConfirmDialog>
      )}
      {toast && <Toast message={toast} onDone={hideToast} />}
    </>
  );
}

function EmailLogin({ onSubmit }: { onSubmit: (email: string) => Promise<LoadResult> }) {
  useDocumentTitle(AUTH_TITLE);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!isEmail(value)) return;
    setBusy(true);
    setError(null);
    const result = await onSubmit(value.trim());
    if (result === 'unauthorized') {
      setError(`L'adresse ${value.trim()} n'est pas autorisée à accéder à cette page. Vérifie qu'il s'agit de la bonne adresse.`);
    } else if (result === 'error') {
      setError('Vérification impossible pour le moment, réessaie.');
    }
    if (result !== 'ok') setBusy(false);
  }

  return (
    <>
      <BrandHeader />
      <div className="page-title">
        <h1 className="display-small">Accès réservé</h1>
        <p className="body-medium">Indique ton adresse email pour gérer les voyages.</p>
      </div>
      <form className="form" onSubmit={submit} noValidate>
        <TextField
          label="Mon email"
          icon={mail}
          type="email"
          inputMode="email"
          autoComplete="email"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setError(null);
          }}
          error={error}
          autoFocus
        />
        <button type="submit" className="btn btn--primary" disabled={!isEmail(value) || busy}>
          Accéder
        </button>
      </form>
    </>
  );
}
