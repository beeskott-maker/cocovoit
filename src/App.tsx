import { HashRouter, Route, Routes } from 'react-router-dom';
import { ApiContext } from './lib/api';
import { AuthProvider } from './components/AuthProvider';
import { OfflineBanner } from './components/OfflineBanner';
import { IS_DEV_ENV } from './lib/env';
import type { Api } from './lib/types';
import { CarFormPage } from './pages/CarFormPage';
import { HomePage, MyTripsPage } from './pages/HomePage';
import { IdentifyPage } from './pages/IdentifyPage';
import { InvitePage } from './pages/InvitePage';
import { JoinPage } from './pages/JoinPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { PrivacyPage } from './pages/PrivacyPage';
import { TripPage } from './pages/TripPage';
import { TripsAdminPage } from './pages/TripsAdminPage';
import { VerifyEmailPage } from './pages/VerifyEmailPage';

export function AppRoutes() {
  return (
    <AuthProvider>
      <div className="app">
        {IS_DEV_ENV && (
          <p className="env-badge" title="Version de test : données de démo, stockées dans ce navigateur">
            DEV
          </p>
        )}
        <OfflineBanner />
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/voyages" element={<MyTripsPage />} />
          <Route path="/identification" element={<IdentifyPage />} />
          <Route path="/verifier/:token" element={<VerifyEmailPage />} />
          <Route path="/confidentialite" element={<PrivacyPage />} />
          <Route path="/j/:code" element={<JoinPage />} />
          <Route path="/t/:code" element={<TripPage />} />
          <Route path="/t/:code/inviter" element={<InvitePage />} />
          <Route path="/t/:code/voiture" element={<CarFormPage />} />
          <Route path="/t/:code/voiture/:carId" element={<CarFormPage />} />
          <Route path="/x/:key" element={<TripsAdminPage />} />
          <Route path="/admin" element={<TripsAdminPage session />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </div>
    </AuthProvider>
  );
}

// HashRouter : GitHub Pages ne sait pas réécrire les URLs vers index.html.
export function App({ api }: { api: Api }) {
  return (
    <ApiContext.Provider value={api}>
      <HashRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <AppRoutes />
      </HashRouter>
    </ApiContext.Provider>
  );
}
