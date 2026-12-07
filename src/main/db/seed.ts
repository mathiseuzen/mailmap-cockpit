import type { OfferInput, ProspectStatus, ScheduleProfile } from '../../shared/types';
import { MailMapDB } from './database';

export const DEFAULT_OFFERS: OfferInput[] = [
  {
    name: 'Offre A — Réponse & Devis Express (Artisans / BTP)',
    target_niche: 'Artisan BTP & Services',
    default_schedule_profile: 'artisan_terrain',
    subject_template: 'Question rapide — {{company_name}}',
    body_template: `Bonjour {{contact_name}},

Je suis étudiant ingénieur à Ivry-sur-Seine et je suis tombé sur {{company_name}} en regardant les professionnels de {{city}}.
{{custom_hook}}

Je construis des petits automatismes pour éviter aux artisans de perdre des chantiers ou leurs soirées sur le tri des demandes de devis et les réponses clients.
J'ai préparé un petit exemple concret de 45 secondes adapté à votre activité — est-ce que je peux vous l'envoyer ici ?

Bonne journée,`,
    followup_1_template: `Bonjour {{contact_name}},

Je me permets de faire remonter mon message de la semaine dernière au cas où il serait passé entre deux chantiers.
Toujours partant pour vous envoyer l'aperçu en 45s si ça peut vous faire gagner du temps sur vos devis.

Bonne journée,`,
    followup_2_template: `Bonjour {{contact_name}},

Je comprends que ce n'est pas votre priorité du moment, je ne vous relancerai plus pour ne pas encombrer votre boîte.
Si un jour l'automatisation des demandes de devis redevient un sujet, je suis juste à côté à Ivry.

Bonne continuation !`,
  },
  {
    name: 'Offre B — Zéro Ressaisie Administrative (PME / Agences)',
    target_niche: 'Agence Immo & PME B2B',
    default_schedule_profile: 'bureau_pme',
    subject_template: 'Gain de temps administratif — {{company_name}}',
    body_template: `Bonjour {{contact_name}},

Je suis étudiant en école d'ingénieur à Ivry-sur-Seine (IPSA) et je développe des outils d'automatisation pour les PME du secteur.
{{custom_hook}}

Beaucoup d'équipes perdent plusieurs heures par semaine à recopier des données de PDF, factures ou emails vers leurs tableaux ou logiciels internes.
J'ai préparé une démo vidéo de 45 secondes montrant comment supprimer cette ressaisie. Puis-je vous l'envoyer ?

Cordialement,`,
    followup_1_template: `Bonjour {{contact_name}},

Je me permets de remonter mon précédent message au cas où il vous aurait échappé.
Est-ce que je peux vous partager la courte vidéo de 45s sur la suppression des ressaisies manuelles ?

Bonne journée,`,
    followup_2_template: `Bonjour {{contact_name}},

Sans retour de votre part, je suppose que le sujet n'est pas prioritaire pour {{company_name}} en ce moment.
Je reste disponible dans le 94 si besoin à l'avenir.

Bonne continuation,`,
  },
  {
    name: 'Offre C — Cockpit Métier Sur Mesure (Commerces / Indépendants)',
    target_niche: 'Commerçant & Indépendant',
    default_schedule_profile: 'artisan_terrain',
    subject_template: 'Petit outil local pour {{company_name}}',
    body_template: `Bonjour {{contact_name}},

Je suis voisin à Ivry-sur-Seine (étudiant ingénieur en automatisation et logiciels sur mesure).
{{custom_hook}}

Je crée de petits logiciels PC très simples pour remplacer les fichiers Excel pénibles (suivi clients, planning, relances automatiques).
J'ai une courte démo de 45 secondes à vous montrer si vous êtes curieux — je vous envoie le lien ?

Belle journée,`,
    followup_1_template: `Bonjour {{contact_name}},

Petit message rapide pour savoir si vous avez pu jeter un œil à mon précédent email.
Je peux vous envoyer l'aperçu en 45s directement par retour de mail.

Bonne journée,`,
    followup_2_template: `Bonjour {{contact_name}},

Je clos ma boucle ici pour ne pas vous déranger davantage. Bon courage pour la suite avec {{company_name}} !

Bien cordialement,`,
  },
];

export function ensureDefaultOffers(db: MailMapDB): void {
  const existing = db.listOffers();
  if (existing.length > 0) return;
  for (const offer of DEFAULT_OFFERS) {
    db.createOffer(offer);
  }
}

interface DemoSeedProspect {
  company_name: string;
  contact_name: string;
  contact_role: string;
  email: string;
  phone: string;
  website: string;
  niche: string;
  schedule_profile: ScheduleProfile;
  address_full: string;
  city: string;
  postal_code: string;
  latitude: number;
  longitude: number;
  status: ProspectStatus;
  offerIndex: number;
  notes: string;
  hook: string;
  subject: string;
  body: string;
  daysOffset: number;
  replyText?: string;
}

const DEMO_PROSPECTS: DemoSeedProspect[] = [
  {
    company_name: 'Menuiserie Val-de-Marne',
    contact_name: 'Marc Lefèvre',
    contact_role: 'Gérant',
    email: 'contact@menuiserie-vdm-demo.fr',
    phone: '01 46 72 11 20',
    website: 'https://menuiserie-vdm-demo.fr',
    niche: 'Artisan BTP',
    schedule_profile: 'artisan_terrain',
    address_full: '42 Avenue Maurice Thorez, 94200 Ivry-sur-Seine',
    city: 'Ivry-sur-Seine',
    postal_code: '94200',
    latitude: 48.8121,
    longitude: 2.3885,
    status: 'replied',
    offerIndex: 0,
    notes: 'Site vitrine propre mais formulaire de contact basique. Très réactif.',
    hook: 'J’ai vu vos chantiers de verrières sur mesure rue Maurice Thorez et les bons avis de vos clients.',
    subject: 'Question rapide — Menuiserie Val-de-Marne',
    body: 'Bonjour Marc,\n\nJe suis étudiant ingénieur à Ivry-sur-Seine...\nJ’ai vu vos chantiers de verrières sur mesure rue Maurice Thorez et les bons avis de vos clients.\n\nJe vous envoie la démo de 45s ?',
    daysOffset: -3,
    replyText: 'Bonjour Mathis, volontiers pour voir votre vidéo de 45s. On perd effectivement beaucoup de temps le soir sur les premiers chiffrages.',
  },
  {
    company_name: 'Agence Immo Seine Sud',
    contact_name: 'Claire Moreau',
    contact_role: 'Directrice d’agence',
    email: 'direction@immo-seine-sud-demo.fr',
    phone: '01 45 21 33 40',
    website: 'https://immo-seine-sud-demo.fr',
    niche: 'Agence Immo',
    schedule_profile: 'bureau_pme',
    address_full: '18 Place de la République, 94200 Ivry-sur-Seine',
    city: 'Ivry-sur-Seine',
    postal_code: '94200',
    latitude: 48.8154,
    longitude: 2.3812,
    status: 'replied',
    offerIndex: 1,
    notes: 'Gestion locative avec dossiers PDF locataires à ressaisir manuellement.',
    hook: 'En passant devant votre vitrine place de la République, j’ai vu que vous gérez beaucoup de locations étudiantes.',
    subject: 'Gain de temps administratif — Agence Immo Seine Sud',
    body: 'Bonjour Claire,\n\nEn passant devant votre vitrine place de la République, j’ai vu que vous gérez beaucoup de locations étudiantes.\n\nPuis-je vous montrer comment automatiser l’extraction des dossiers PDF ?',
    daysOffset: -2,
    replyText: 'Bonjour, notre assistante passe effectivement des heures sur les justificatifs. Envoyez-moi votre aperçu.',
  },
  {
    company_name: 'Plomberie Chauffage Ivry',
    contact_name: 'Karim Benali',
    contact_role: 'Artisan gérant',
    email: 'karim@plomberie-ivry-demo.fr',
    phone: '06 14 22 98 41',
    website: 'https://plomberie-ivry-demo.fr',
    niche: 'Artisan BTP',
    schedule_profile: 'artisan_terrain',
    address_full: '75 Rue Lénine, 94200 Ivry-sur-Seine',
    city: 'Ivry-sur-Seine',
    postal_code: '94200',
    latitude: 48.8092,
    longitude: 2.3917,
    status: 'followup_due',
    offerIndex: 0,
    notes: 'Avis Google mentionnent parfois des rappels tardifs en hiver.',
    hook: 'J’ai remarqué vos dépannages rapides dans le quartier Petit-Ivry.',
    subject: 'Question rapide — Plomberie Chauffage Ivry',
    body: 'Bonjour Karim,\n\nJ’ai remarqué vos dépannages rapides dans le quartier Petit-Ivry.\nJe peux vous montrer un pré-qualificateur de pannes en 45s ?',
    daysOffset: -6,
  },
  {
    company_name: 'Garage Méca Vitry',
    contact_name: 'Pascal Girard',
    contact_role: 'Chef d’atelier',
    email: 'atelier@meca-vitry-demo.fr',
    phone: '01 46 80 54 12',
    website: 'https://meca-vitry-demo.fr',
    niche: 'Garage Auto',
    schedule_profile: 'artisan_terrain',
    address_full: '112 Avenue Paul Vaillant-Couturier, 94400 Vitry-sur-Seine',
    city: 'Vitry-sur-Seine',
    postal_code: '94400',
    latitude: 48.7924,
    longitude: 2.3921,
    status: 'followup_due',
    offerIndex: 0,
    notes: 'Très occupé au pont le matin.',
    hook: 'J’ai vu que vous faites les révisions multimarques sans rendez-vous sur l’avenue Paul Vaillant-Couturier.',
    subject: 'Question rapide — Garage Méca Vitry',
    body: 'Bonjour Pascal,\n\nJ’ai vu que vous faites les révisions multimarques sans rendez-vous sur l’avenue Paul Vaillant-Couturier.\nPuis-je vous partager un exemple de réponse auto client ?',
    daysOffset: -7,
  },
  {
    company_name: 'Cabinet Comptable Charenton',
    contact_name: 'Sophie Delmas',
    contact_role: 'Expert-comptable associée',
    email: 's.delmas@cabinet-charenton-demo.fr',
    phone: '01 43 75 19 88',
    website: 'https://cabinet-charenton-demo.fr',
    niche: 'Cabinet Comptable',
    schedule_profile: 'bureau_pme',
    address_full: '9 Rue de Paris, 94220 Charenton-le-Pont',
    city: 'Charenton-le-Pont',
    postal_code: '94220',
    latitude: 48.8219,
    longitude: 2.4113,
    status: 'followup_due',
    offerIndex: 1,
    notes: 'Cible idéale pour automatisation relances pièces manquantes.',
    hook: 'Votre cabinet accompagne pas mal de commerces entre Charenton et Bercy.',
    subject: 'Gain de temps administratif — Cabinet Comptable Charenton',
    body: 'Bonjour Sophie,\n\nVotre cabinet accompagne pas mal de commerces entre Charenton et Bercy.\nJe peux vous montrer une démo de tri automatique de factures PDF ?',
    daysOffset: -5,
  },
  {
    company_name: 'Boulangerie Lemoine',
    contact_name: 'Lucie Lemoine',
    contact_role: 'Gérante',
    email: 'bonjour@boulangerie-lemoine-demo.fr',
    phone: '01 46 58 90 12',
    website: '',
    niche: 'Restaurateur & Commerce',
    schedule_profile: 'artisan_terrain',
    address_full: '28 Rue Gabriel Péri, 94200 Ivry-sur-Seine',
    city: 'Ivry-sur-Seine',
    postal_code: '94200',
    latitude: 48.8172,
    longitude: 2.3841,
    status: 'scheduled',
    offerIndex: 2,
    notes: 'Commandes traiteur encore gérées sur cahier papier.',
    hook: 'J’ai vu votre formule traiteur pour les entreprises d’Ivry.',
    subject: 'Petit outil local pour Boulangerie Lemoine',
    body: 'Bonjour Lucie,\n\nJ’ai vu votre formule traiteur pour les entreprises d’Ivry.\nJ’ai une courte démo de 45 secondes d’un mini-outil de suivi commandes. Je vous l’envoie ?',
    daysOffset: 1,
  },
  {
    company_name: 'Électricité Bâtiment 13',
    contact_name: 'Thomas Renard',
    contact_role: 'Dirigeant',
    email: 't.renard@elec13-demo.fr',
    phone: '06 78 12 44 09',
    website: 'https://elec13-demo.fr',
    niche: 'Artisan BTP',
    schedule_profile: 'artisan_terrain',
    address_full: '64 Avenue de Choisy, 75013 Paris',
    city: 'Paris',
    postal_code: '75013',
    latitude: 48.8248,
    longitude: 2.3612,
    status: 'scheduled',
    offerIndex: 0,
    notes: 'Proche Porte de Choisy.',
    hook: 'J’ai vu vos interventions de mise aux normes électriques dans le 13e.',
    subject: 'Question rapide — Électricité Bâtiment 13',
    body: 'Bonjour Thomas,\n\nJ’ai vu vos interventions de mise aux normes électriques dans le 13e.\nEst-ce que je peux vous envoyer mon exemple en 45s ?',
    daysOffset: 1,
  },
  {
    company_name: 'Studio Architecture Tolbiac',
    contact_name: 'Julien Mercier',
    contact_role: 'Architecte DPLG',
    email: 'j.mercier@tolbiac-archi-demo.fr',
    phone: '01 45 84 61 00',
    website: 'https://tolbiac-archi-demo.fr',
    niche: 'PME & Studio',
    schedule_profile: 'bureau_pme',
    address_full: '120 Rue de Tolbiac, 75013 Paris',
    city: 'Paris',
    postal_code: '75013',
    latitude: 48.8264,
    longitude: 2.3568,
    status: 'sent',
    offerIndex: 1,
    notes: 'Beaucoup de comptes-rendus de chantier à mettre en forme.',
    hook: 'Vos rénovations d’ateliers vers Bibliothèque François-Mitterrand sont super propres.',
    subject: 'Gain de temps administratif — Studio Architecture Tolbiac',
    body: 'Bonjour Julien,\n\nVos rénovations d’ateliers vers Bibliothèque François-Mitterrand sont super propres.\nJe vous envoie une démo de 45s sur l’automatisation de comptes-rendus ?',
    daysOffset: -1,
  },
  {
    company_name: 'Nettoyage Pro Alfortville',
    contact_name: 'Nadia Haddad',
    contact_role: 'Responsable exploitation',
    email: 'exploitation@nettoyage-alfort-demo.fr',
    phone: '01 43 76 42 15',
    website: 'https://nettoyage-alfort-demo.fr',
    niche: 'Services B2B',
    schedule_profile: 'bureau_pme',
    address_full: '55 Rue Paul Vaillant-Couturier, 94140 Alfortville',
    city: 'Alfortville',
    postal_code: '94140',
    latitude: 48.8045,
    longitude: 2.4192,
    status: 'followed_up_1',
    offerIndex: 1,
    notes: 'Relance 1 partie proprement dans le même fil.',
    hook: 'J’ai vu que vous gérez l’entretien de plusieurs copropriétés à Alfortville.',
    subject: 'Gain de temps administratif — Nettoyage Pro Alfortville',
    body: 'Bonjour Nadia,\n\nJ’ai vu que vous gérez l’entretien de plusieurs copropriétés à Alfortville.\nJe peux vous partager un aperçu en 45s ?',
    daysOffset: -8,
  },
  {
    company_name: 'Brasserie du Quai Ivry',
    contact_name: 'Antoine Roux',
    contact_role: 'Restaurateur',
    email: 'antoine@brasserie-quai-demo.fr',
    phone: '01 46 71 09 30',
    website: 'https://brasserie-quai-demo.fr',
    niche: 'Restaurateur',
    schedule_profile: 'artisan_terrain',
    address_full: '12 Quai Jean Compagnon, 94200 Ivry-sur-Seine',
    city: 'Ivry-sur-Seine',
    postal_code: '94200',
    latitude: 48.8186,
    longitude: 2.3982,
    status: 'meeting',
    offerIndex: 2,
    notes: 'RDV prévu vendredi 15h sur place pour montrer le cockpit réservations/stocks.',
    hook: 'Je passe régulièrement devant la brasserie près de Quai d’Ivry.',
    subject: 'Petit outil local pour Brasserie du Quai Ivry',
    body: 'Bonjour Antoine,\n\nJe passe régulièrement devant la brasserie près de Quai d’Ivry.\nOn se fait un rapide aperçu ?',
    daysOffset: -5,
    replyText: 'Passez vendredi vers 15h après le service du midi qu’on regarde ça ensemble.',
  },
  {
    company_name: 'Serrurerie Express Kremlin',
    contact_name: 'David Simon',
    contact_role: 'Gérant',
    email: 'contact@serrurerie-kb-demo.fr',
    phone: '01 46 70 88 11',
    website: 'https://serrurerie-kb-demo.fr',
    niche: 'Artisan BTP',
    schedule_profile: 'artisan_terrain',
    address_full: '40 Avenue de Fontainebleau, 94270 Le Kremlin-Bicêtre',
    city: 'Le Kremlin-Bicêtre',
    postal_code: '94270',
    latitude: 48.8101,
    longitude: 2.3607,
    status: 'won',
    offerIndex: 0,
    notes: 'Premier client pilote ! Automatisation devis porte blindée + accusé SMS/Mail.',
    hook: 'J’ai vu votre boutique avenue de Fontainebleau au Kremlin-Bicêtre.',
    subject: 'Question rapide — Serrurerie Express Kremlin',
    body: 'Bonjour David,\n\nJ’ai vu votre boutique avenue de Fontainebleau au Kremlin-Bicêtre.\nJe peux vous montrer comment qualifier vos demandes de dépannage en 30 secondes ?',
    daysOffset: -14,
    replyText: 'Top la démo, on lance un pilote sur nos demandes web ce mois-ci.',
  },
  {
    company_name: 'Couverture & Zinc Montrouge',
    contact_name: 'Bruno Martin',
    contact_role: 'Gérant',
    email: 'ancien-mail-invalide@couverture-montrouge-demo.fr',
    phone: '01 42 53 10 10',
    website: '',
    niche: 'Artisan BTP',
    schedule_profile: 'artisan_terrain',
    address_full: '88 Avenue Aristide Briand, 92120 Montrouge',
    city: 'Montrouge',
    postal_code: '92120',
    latitude: 48.8162,
    longitude: 2.3235,
    status: 'bounced',
    offerIndex: 0,
    notes: 'Mailer-Daemon reçu. Chercher le bon email sur leur fiche PagesJaunes.',
    hook: 'J’ai vu vos chantiers toiture sur Montrouge.',
    subject: 'Question rapide — Couverture & Zinc Montrouge',
    body: 'Bonjour Bruno,\n\nJ’ai vu vos chantiers toiture sur Montrouge.\nPuis-je vous montrer un aperçu de pré-devis toiture ?',
    daysOffset: -4,
  },
];

export function seedDemoData(db: MailMapDB): { insertedCount: number } {
  ensureDefaultOffers(db);
  const offers = db.listOffers();
  let insertedCount = 0;

  for (const item of DEMO_PROSPECTS) {
    if (db.getProspectByEmail(item.email)) continue;

    const offer = offers[item.offerIndex] ?? offers[0] ?? null;
    const p = db.createProspect({
      company_name: item.company_name,
      contact_name: item.contact_name,
      contact_role: item.contact_role,
      email: item.email,
      phone: item.phone,
      website: item.website || null,
      niche: item.niche,
      schedule_profile: item.schedule_profile,
      address_full: item.address_full,
      city: item.city,
      postal_code: item.postal_code,
      latitude: item.latitude,
      longitude: item.longitude,
      geocode_precision: 'exact_street',
      offer_id: offer ? offer.id : null,
      notes: item.notes,
      source: 'demo',
    });

    db.setProspectMxStatus(p.id, item.status === 'bounced' ? -1 : 1);

    const eventDate = new Date(Date.now() + item.daysOffset * 86_400_000);
    eventDate.setHours(item.schedule_profile === 'artisan_terrain' ? 7 : 8, 42, 17, 0);
    const iso = eventDate.toISOString();
    const threadId = `demo-thread-${p.id}`;

    if (item.status === 'scheduled') {
      db.createMessage({
        prospect_id: p.id,
        direction: 'outbound',
        sequence_step: 'initial',
        state: 'queued',
        subject: item.subject,
        body_text: item.body,
        custom_hook_used: item.hook,
        scheduled_for: iso,
      });
      db.setProspectStatus(p.id, 'scheduled');
    } else {
      db.createMessage({
        prospect_id: p.id,
        direction: 'outbound',
        sequence_step: 'initial',
        state: 'sent',
        subject: item.subject,
        body_text: item.body,
        custom_hook_used: item.hook,
        scheduled_for: iso,
        sent_or_received_at: iso,
        gmail_message_id: `demo-msg-init-${p.id}`,
        gmail_thread_id: threadId,
        rfc_message_id_header: `<demo-${p.id}@mailmap.local>`,
      });

      if (item.status === 'followed_up_1') {
        const fuIso = new Date(eventDate.getTime() + 5 * 86_400_000).toISOString();
        db.createMessage({
          prospect_id: p.id,
          direction: 'outbound',
          sequence_step: 'followup_1',
          state: 'sent',
          subject: `Re: ${item.subject}`,
          body_text: `Bonjour ${item.contact_name},\n\nJe me permets de faire remonter mon message de la semaine dernière.\nToujours partant pour vous envoyer l'aperçu de 45s.\n\nBonne journée,\nMathis Euzen`,
          scheduled_for: fuIso,
          sent_or_received_at: fuIso,
          gmail_message_id: `demo-msg-fu1-${p.id}`,
          gmail_thread_id: threadId,
        });
      }

      if (item.replyText) {
        const replyIso = new Date(eventDate.getTime() + 14_400_000).toISOString();
        db.createMessage({
          prospect_id: p.id,
          direction: 'inbound',
          sequence_step: 'manual_reply',
          state: 'received',
          subject: `Re: ${item.subject}`,
          body_text: item.replyText,
          sent_or_received_at: replyIso,
          gmail_message_id: `demo-msg-reply-${p.id}`,
          gmail_thread_id: threadId,
        });
        db.setProspectStatus(p.id, item.status, {
          gmail_thread_id: threadId,
          last_contacted_at: iso,
          replied_at: replyIso,
        });
      } else {
        const dueIso =
          item.status === 'followup_due'
            ? new Date(Date.now() - 3600_000).toISOString()
            : new Date(eventDate.getTime() + 5 * 86_400_000).toISOString();
        db.setProspectStatus(p.id, item.status, {
          gmail_thread_id: threadId,
          last_contacted_at: iso,
          next_followup_due_at: dueIso,
        });
      }
    }

    insertedCount += 1;
  }

  return { insertedCount };
}

export function clearDemoData(db: MailMapDB): { deletedCount: number } {
  const info = db.raw.prepare("DELETE FROM prospects WHERE source = 'demo'").run();
  return { deletedCount: Number(info.changes) };
}
