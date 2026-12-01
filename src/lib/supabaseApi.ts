import { createClient, type PostgrestError } from '@supabase/supabase-js';
import { ApiError, type Account, type AccountDeletionPreview, type AdminTrip, type AdminUser, type EmailVerification, type EmailVerificationStatus, type Api, type LoginResult, type MyTrip, type TripPreview, type TripState } from './types';

function toApiError(error: PostgrestError): ApiError {
  switch (error.code) {
    case '28P01':
      return new ApiError(error.message, 'unauthenticated');
    case '28000':
      return new ApiError(error.message, 'forbidden');
    case '42501':
      return new ApiError(error.message, 'unauthorized_email');
    case 'P0002':
      return new ApiError(error.message, 'not_found');
    case '22023':
    case '23514':
      return new ApiError(error.message, 'invalid');
    default:
      if (!navigator.onLine) return new ApiError('Pas de réseau, réessaie une fois connecté.', 'unknown');
      return new ApiError('Une erreur est survenue, réessaie.', 'unknown');
  }
}

export function createSupabaseApi(url: string, anonKey: string): Api {
  const client = createClient(url, anonKey, { auth: { persistSession: false } });

  async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await client.rpc(fn, args);
    if (error) throw toApiError(error);
    return data as T;
  }

  return {
    mode: 'supabase',
    login: (email, name, phone, request, next) =>
      rpc<LoginResult>('login', {
        p_email: email,
        p_name: name ?? null,
        p_phone: phone ?? null,
        p_request: request ?? null,
        p_next: next ?? null,
      }),
    verifyEmail: (token) => rpc<EmailVerification>('verify_email', { p_token: token }),
    emailVerificationStatus: (request) =>
      rpc<EmailVerificationStatus>('email_verification_status', { p_request: request }),
    me: (token) => rpc<Account>('me', { p_token: token }),
    setPhone: (token, phone) => rpc<Account>('set_phone', { p_token: token, p_phone: phone }),
    logout: (token) => rpc('logout', { p_token: token }),
    accountDeletionPreview: (token) => rpc<AccountDeletionPreview>('account_deletion_preview', { p_token: token }),
    deleteAccount: (token, email) => rpc('delete_account', { p_token: token, p_email: email }),
    createTrip: (token, t) =>
      rpc<string>('create_trip', {
        p_token: token,
        p_name: t.name,
        p_destination: t.destination,
        p_starts_on: t.startsOn,
        p_ends_on: t.endsOn,
      }),
    getTripPreview: (code) => rpc<TripPreview | null>('get_trip_preview', { p_code: code }),
    joinTrip: (token, code) => rpc('join_trip', { p_token: token, p_code: code }),
    myTrips: (token) => rpc<MyTrip[]>('my_trips', { p_token: token }),
    emailTripRecap: (token, code) => rpc<{ email: string }>('email_trip_recap', { p_token: token, p_code: code }),
    async pushPublicKey() {
      const key = await rpc<string | null>('push_public_key', {});
      if (key) return key;
      // Clés pas encore créées : la fonction d'envoi les crée à son premier appel.
      await fetch(`${url}/functions/v1/push-send`, { method: 'POST' }).catch(() => undefined);
      return rpc<string | null>('push_public_key', {});
    },
    pushSubscribe: (token, sub) =>
      rpc('push_subscribe', { p_token: token, p_endpoint: sub.endpoint, p_p256dh: sub.p256dh, p_auth: sub.auth }),
    pushUnsubscribe: (token, endpoint) => rpc('push_unsubscribe', { p_token: token, p_endpoint: endpoint }),
    getTripState: (token, code) => rpc<TripState>('get_trip_state', { p_token: token, p_code: code }),
    saveCar: (token, code, input) =>
      rpc<string>('save_car', {
        p_token: token,
        p_code: code,
        p_car_id: input.carId,
        p_seats: input.seats,
        p_legs: input.legs,
      }),
    deleteCar: (token, code, carId) => rpc('delete_car', { p_token: token, p_code: code, p_car_id: carId }),
    deleteTrip: (token, code) => rpc('delete_trip', { p_token: token, p_code: code }),
    takeSeat: (token, code, legId) => rpc('take_seat', { p_token: token, p_code: code, p_leg_id: legId }),
    leaveSeat: (token, code, legId) => rpc('leave_seat', { p_token: token, p_code: code, p_leg_id: legId }),
    adminListTrips: (key, email) => rpc<AdminTrip[]>('admin_list_trips', { p_key: key, p_email: email }),
    adminListUsers: (key, email) => rpc<AdminUser[]>('admin_list_users', { p_key: key, p_email: email }),
    adminDeleteUser: (key, email, userEmail) =>
      rpc('admin_delete_user', { p_key: key, p_email: email, p_user_email: userEmail }),
    isAdmin: (token) => rpc<boolean>('is_admin', { p_token: token }),
    adminSessionTrips: (token) => rpc<AdminTrip[]>('admin_session_trips', { p_token: token }),
    adminSessionUsers: (token) => rpc<AdminUser[]>('admin_session_users', { p_token: token }),
    adminSessionDeleteTrip: (token, code) => rpc('admin_session_delete_trip', { p_token: token, p_code: code }),
    adminSessionDeleteUser: (token, userEmail) =>
      rpc('admin_session_delete_user', { p_token: token, p_user_email: userEmail }),
    adminDeleteTrip: (key, email, code) =>
      rpc('admin_delete_trip', { p_key: key, p_email: email, p_code: code }),
  };
}
