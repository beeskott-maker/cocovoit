import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { IdentityForm } from '../components/IdentityForm';
import { useAuth } from '../lib/auth';

/**
 * Connexion au compte (#/identification?suite=/…) : email, puis nom si le
 * compte n'existe pas encore. Ensuite, retour à la page demandée.
 */
export function IdentifyPage() {
  const navigate = useNavigate();
  const { auth, login } = useAuth();
  const [params] = useSearchParams();
  const next = params.get('suite');
  // Uniquement une page de l'appli, jamais une adresse externe.
  const target = next?.startsWith('/') && !next.startsWith('//') ? next : '/voyages';

  if (auth.status === 'connected') return <Navigate to={target} replace />;

  return (
    <IdentityForm
      title="Qui es-tu ?"
      intro="Connecte-toi avec ton email. Si c'est ta première fois, on t'enverra un lien pour le confirmer."
      disabled={auth.status === 'loading'}
      onEmail={(email, request) => login(email, undefined, undefined, request ?? null, target)}
      onName={async (email, name, phone, request) => {
        await login(email, name, phone, request);
        navigate(target, { replace: true });
      }}
    />
  );
}
