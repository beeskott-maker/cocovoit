import { screen, within } from '@testing-library/react';
import { DEMO_ADMIN_EMAIL, DEMO_ADMIN_KEY } from '../lib/localApi';
import { createTestApi, loginAs, renderApp, seedTrip, signIn } from '../test/renderApp';

describe('Page de gestion des voyages (#/x/<clé>)', () => {
  it('liste les voyages, permet de les ouvrir et de les supprimer après confirmation', async () => {
    const api = createTestApi();
    const { code } = await seedTrip(api);
    await api.createTrip(await loginAs(api, 'zoe@example.com', 'Zoé'), {
      name: 'Anniversaire',
      destination: 'Annecy',
      startsOn: '2026-12-05',
      endsOn: '2026-12-06',
    });
    const { user } = renderApp(`/x/${DEMO_ADMIN_KEY}`, api);

    // Authentification par adresse email.
    expect(await screen.findByRole('heading', { name: 'Accès réservé' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Mon email'), DEMO_ADMIN_EMAIL);
    await user.click(screen.getByRole('button', { name: 'Accéder' }));

    expect(await screen.findByText('2 voyages')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Créer un voyage' })).toHaveAttribute('href', '/voyages?creer=1');
    const table = screen.getByRole('table');
    expect(within(table).getAllByRole('columnheader').map((c) => c.textContent)).toEqual([
      'Voyage',
      'Dates',
      'Destination',
      'Participants',
      'Voitures',
      'Créé le',
      'Actions',
    ]);
    const we = screen.getByRole('row', { name: 'WE dans le Beaujolais' });
    expect(within(we).getAllByRole('cell').map((c) => c.textContent).slice(2, 4)).toEqual(['2', '1']);
    expect(within(we).getByRole('link', { name: 'Ouvrir' })).toHaveAttribute('href', `/j/${code}`);

    // Utilisateurs : email, nombre de voyages et de voitures.
    const users = screen.getByRole('region', { name: 'Utilisateurs' });
    const zoe = within(users).getByRole('article', { name: 'Zoé' });
    expect(zoe).toHaveTextContent('zoe@example.com');
    expect(zoe).toHaveTextContent('1 voyage · 0 voiture · inscrit·e le');

    // Annulation : rien n'est supprimé.
    await user.click(within(we).getByRole('button', { name: 'Supprimer' }));
    let dialog = screen.getByRole('alertdialog', { name: 'Supprimer « WE dans le Beaujolais » ?' });
    expect(dialog).toHaveTextContent('2 participants');
    expect(dialog).toHaveTextContent('1 voiture');
    await user.click(within(dialog).getByRole('button', { name: 'Annuler' }));
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: 'WE dans le Beaujolais' })).toBeInTheDocument();

    // Confirmation : le voyage disparaît et son lien n'existe plus.
    await user.click(within(we).getByRole('button', { name: 'Supprimer' }));
    dialog = screen.getByRole('alertdialog', { name: 'Supprimer « WE dans le Beaujolais » ?' });
    await user.click(within(dialog).getByRole('button', { name: 'Supprimer' }));
    expect(await screen.findByText('1 voyage')).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('row', { name: 'WE dans le Beaujolais' })).not.toBeInTheDocument();
    expect(screen.getByRole('row', { name: 'Anniversaire' })).toBeInTheDocument();
    expect(await api.getTripPreview(code)).toBeNull();

    // Suppression d'un utilisateur après confirmation : Zoé était seule dans
    // « Anniversaire », le voyage part avec son compte.
    const zoeCard = within(screen.getByRole('region', { name: 'Utilisateurs' })).getByRole('article', { name: 'Zoé' });
    await user.click(within(zoeCard).getByRole('button', { name: 'Supprimer' }));
    dialog = screen.getByRole('alertdialog', { name: 'Supprimer le compte de Zoé\u00a0?' });
    expect(dialog).toHaveTextContent('zoe@example.com');
    expect(dialog).toHaveTextContent('1 voyage');
    await user.click(within(dialog).getByRole('button', { name: 'Supprimer' }));
    expect(await screen.findByText('0 voyage')).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Zoé' })).not.toBeInTheDocument();
    expect(screen.queryByRole('row', { name: 'Anniversaire' })).not.toBeInTheDocument();

    // L'adresse est mémorisée jusqu'à la déconnexion.
    await user.click(screen.getByRole('button', { name: 'Se déconnecter' }));
    expect(screen.getByRole('heading', { name: 'Accès réservé' })).toBeInTheDocument();
  });

  it('refuse une autre adresse avec un message clair', async () => {
    const api = createTestApi();
    await seedTrip(api);
    const { user } = renderApp(`/x/${DEMO_ADMIN_KEY}`, api);
    await user.type(await screen.findByLabelText('Mon email'), 'pirate@example.com');
    await user.click(screen.getByRole('button', { name: 'Accéder' }));
    expect(await screen.findByText(/L'adresse pirate@example\.com n'est pas autorisée à accéder à cette page/)).toBeInTheDocument();
    expect(screen.getByLabelText('Mon email')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByText('WE dans le Beaujolais')).not.toBeInTheDocument();
  });

  it("se souvient de l'adresse au retour sur la page", async () => {
    const api = createTestApi();
    await seedTrip(api);
    localStorage.setItem('cocovoit:admin-email', DEMO_ADMIN_EMAIL);
    renderApp(`/x/${DEMO_ADMIN_KEY}`, api);
    expect(await screen.findByText('1 voyage')).toBeInTheDocument();
  });

  it('affiche la page introuvable avec une mauvaise clé, sans formulaire', async () => {
    const api = createTestApi();
    await seedTrip(api);
    renderApp('/x/mauvaise-cle', api);
    expect(await screen.findByRole('heading', { name: 'Ce voyage est tombé du cocotier !' })).toBeInTheDocument();
    expect(screen.queryByText('WE dans le Beaujolais')).not.toBeInTheDocument();
  });
});

describe('Gestion depuis le pied de page de Mes voyages (#/admin)', () => {
  /** Connexion de l'administrateur après le lien de vérification : session vérifiée. */
  async function adminSession(api: ReturnType<typeof createTestApi>): Promise<string> {
    const sent = await api.login(DEMO_ADMIN_EMAIL);
    if (sent.status !== 'verification_sent') throw new Error('lien attendu');
    await api.verifyEmail((await api.demoVerificationToken!(sent.request))!);
    const res = await api.login(DEMO_ADMIN_EMAIL, 'Admin', null, sent.request);
    if (res.status !== 'ok') throw new Error('login');
    return res.token;
  }

  it("affiche le lien « Administration » et la gestion pour l'administrateur vérifié", async () => {
    const api = createTestApi({ emailVerification: true });
    signIn(await adminSession(api));
    const { user } = renderApp('/voyages', api);
    await user.click(await screen.findByRole('link', { name: 'Administration' }));
    expect(await screen.findByRole('heading', { name: 'Utilisateurs' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Mon email')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Retour à Mes voyages' })).toHaveAttribute('href', '/voyages');
  });

  it("n'affiche ni le lien ni la gestion pour un autre compte", async () => {
    const api = createTestApi();
    signIn(await loginAs(api, 'zoe@example.com', 'Zoé'));
    renderApp('/voyages', api);
    expect(await screen.findByText('Connecté·e en tant que Zoé')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Administration' })).not.toBeInTheDocument();
  });

  it("refuse l'administrateur connecté sans le lien de vérification", async () => {
    const api = createTestApi();
    signIn(await loginAs(api, DEMO_ADMIN_EMAIL, 'Admin'));
    renderApp('/admin', api);
    expect(await screen.findByRole('heading', { name: 'Ce voyage est tombé du cocotier !' })).toBeInTheDocument();
    expect(screen.queryByText('Utilisateurs')).not.toBeInTheDocument();
  });
});
