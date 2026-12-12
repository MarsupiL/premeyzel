import {
  profilePreview,
  rememberProfile,
  cachedProfilePhoto,
  rememberProfilePhoto,
  clearProfilePreview,
  profileSessionMatches,
} from './profile-cache.js';
import { loadingPlaceholder } from './loading-ui.js';
import { isExpired, expiryTime } from './post-expiry.js';
import { escapeHTML as esc } from './html.js';
import { normalizeSearch } from './search.js';
import {
  tripsPage,
  tripResults,
  tripDateHelp,
  tripFields,
  tripDetail,
  updateTripForm,
  tripInput,
} from './trips.js';
import { emailForm, mountEmailForm, authFormBusy, authMode } from './auth-ui.js';
import { pushSettings, syncPushAccount, disconnectPush } from './push-ui.js';
import {
  notificationDestination,
  rememberNotificationDestination,
  takeNotificationDestination,
} from './notification-links.js';
import {
  setMessagingAccount,
  mountMessages,
  unmountMessages,
  refreshInbox,
  openContact,
} from './messages-ui.js';
import { icon } from './icons.js';
import { openFeedback, clearFeedbackDraft } from './feedback-ui.js';
import { villageArt, cardArt } from './art.js';
import { defaultArt, preparePhoto, photoSource } from './photos.js';
import { API_BASE, request, allPages, sessionGeneration, isSessionChange } from './api-client.js';
import { initializeAuth, authConfig, currentAccount, signIn, signOut } from './auth.js';
import { mountTrails, unmountTrails, requestTrailCompose } from './lazy-trails.js';
import { setTrailAccount, claimLegacyTrails, hasLegacyTrails } from './trail-api.js';

const $ = (s) => document.querySelector(s);

const AD_CATEGORIES = [
  'À louer',
  'À prêter',
  'À donner',
  'À échanger',
  'Services',
  'Je recherche',
  'À vendre',
  'Perdu / trouvé',
];
const EVENT_CATEGORIES = ['Rencontre', 'Convivialité', 'Atelier', 'Sport', 'Culture'];
const navs = [
  ['accueil', 'home', 'Le village'],
  ['evenements', 'calendar', 'Événements'],
  ['trajets', 'car', 'Trajets'],
  ['annonces', 'tag', 'Petites annonces'],
  ['balades', 'trail', 'Balades'],
];
let user = null,
  events = [],
  ads = [],
  trips = [],
  tripDate = '',
  filteredTripDate = '',
  filteredTrips = [],
  members = [],
  loading = true,
  loadError = '',
  authError = '',
  query = '',
  filter = 'Tout',
  draft = null,
  focusBeforeDialog = null,
  refreshing = null,
  installPrompt = null;
const loadedLists = new Set();
const listUpdated = new Map();
const listRequests = new Map();
function fetchList(kind) {
  if (listRequests.has(kind)) return listRequests.get(kind);
  const task = allPages(
    kind === 'members' ? 'admin/users' : 'posts?kind=' + kind,
    kind === 'members' ? 'users' : 'posts',
  ).finally(() => {
    if (listRequests.get(kind) === task) listRequests.delete(kind);
  });
  listRequests.set(kind, task);
  return task;
}
function neededLists(page = route()) {
  if (['compte', 'connexion', 'admin'].includes(page) && user)
    return ['events', 'ads', 'trips', ...(page === 'admin' && isAdmin() ? ['members'] : [])];
  return (
    {
      accueil: ['events'],
      evenements: ['events'],
      annonces: user ? ['ads'] : [],
      trajets: user ? ['trips'] : [],
    }[page] || []
  );
}
const listLoading = (kind) => !loadedLists.has(kind) && navigator.onLine && !loadError;
let photoGeneration = 0;
const imageURLs = new Map();
const imageLoads = new Map();
const startedPhotos = new WeakSet();
const photoObserver =
  typeof IntersectionObserver === 'undefined'
    ? null
    : new IntersectionObserver(
        (entries) => {
          for (const entry of entries)
            if (entry.isIntersecting) {
              photoObserver.unobserve(entry.target);
              loadPhoto(entry.target);
            }
        },
        { rootMargin: '200px' },
      );
let profileDraft = null;
let renderedAccount = '';
let tripExpiryTimer = null;
let detailRequest = 0,
  linkedEvent = '';
function avatar(person, cls = '') {
  const photo = person?.photo,
    initial = person?.name?.trim().slice(0, 1).toUpperCase() || '?';
  const local =
    cachedProfilePhoto(person) ||
    (typeof photo === 'string' && photo.startsWith('data:image/jpeg;base64,') ? photo : '');
  const remote = typeof photo === 'string' && photo.startsWith('/api/residents/');
  return `<span class="avatar avatar-photo ${cls}">${esc(initial)}${local || remote ? `<img ${local ? `src="${esc(local)}"` : ''} ${remote ? `data-private-photo="${esc(API_BASE + photo)}"` : ''} alt="">` : ''}</span>`;
}
const isAdmin = () => ['owner', 'admin'].includes(user?.role);
const firstName = () => user?.name.split(/\s+/)[0] || '';
const roleName = (role) =>
  ({ owner: 'Propriétaire', admin: 'Administrateur', member: 'Habitant' })[role] || 'Habitant';
const route = () => {
  const r = location.hash.replace('#/', '').split('?')[0];
  return [
    'accueil',
    'connexion',
    'compte',
    'evenements',
    'trajets',
    'annonces',
    'balades',
    'admin',
    'confidentialite',
    'messages',
  ].includes(r)
    ? r
    : 'accueil';
};
const dateText = (value) =>
  new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }).format(
    new Date(value.slice(0, 10) + 'T12:00:00'),
  );
const badge = (text, kind = '') => `<span class="badge ${kind}">${esc(text)}</span>`;
const title = (kicker, heading, text, button = '') =>
  `<div class="page-heading"><div><p class="eyebrow">${kicker}</p><h1>${heading}</h1>${text ? `<p>${text}</p>` : ''}</div>${button}</div>`;
const empty = (heading, text) =>
  `<div class="empty">${icon('leaf')}<h3>${heading}</h3><p>${text}</p></div>`;
const publish = (kind, label) =>
  `<button class="btn primary" data-action="compose" data-kind="${kind}">${icon('plus')}${label}</button>`;
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').classList.add('visible');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => $('#toast').classList.remove('visible'), 6000);
}
function clearPhotos() {
  photoGeneration++;
  photoObserver?.disconnect();
  for (const url of imageURLs.values()) URL.revokeObjectURL(url);
  imageURLs.clear();
  imageLoads.clear();
}
function visual(post, kind) {
  const photo = post.photo,
    local =
      typeof photo === 'string' &&
      (photo.startsWith('data:image/jpeg;') || photo.startsWith('sample:'))
        ? photoSource(photo)
        : null;
  return `<span class="post-visual">${cardArt(defaultArt(kind, post.category))}${local ? `<img class="post-photo" loading="lazy" decoding="async" alt="" src="${esc(local)}">` : photo?.startsWith(API_BASE + '/api/posts/') ? `<img class="post-photo" alt="" data-private-photo="${esc(photo)}">` : ''}</span>`;
}
function loadPhotos() {
  // Rebuild observation from live nodes so removed cards are not retained.
  photoObserver?.disconnect();
  for (const img of document.querySelectorAll('[data-private-photo]')) {
    if (startedPhotos.has(img)) continue;
    img.decoding = 'async';
    if (!photoObserver || img.closest('.profile-button, .profile-summary, #profile-photo-preview'))
      loadPhoto(img);
    else photoObserver.observe(img);
  }
}
async function loadPhoto(img) {
  if (!img.isConnected || startedPhotos.has(img)) return;
  startedPhotos.add(img);
  const account = user?.id;
  const photoSerial = photoGeneration;
  const url = img.dataset.privatePhoto;
  try {
    let object = imageURLs.get(url);
    if (!object) {
      if (!imageLoads.has(url)) {
        const serial = sessionGeneration();
        const loading = request(url.slice((API_BASE + '/api/').length), { blob: true })
          .then((blob) => {
            if (
              serial !== sessionGeneration() ||
              account !== user?.id ||
              photoSerial !== photoGeneration
            )
              return null;
            if (url === API_BASE + user?.photo)
              void rememberProfilePhoto(account, user.photo, blob);
            const objectURL = URL.createObjectURL(blob);
            imageURLs.set(url, objectURL);
            return objectURL;
          })
          .finally(() => {
            if (imageLoads.get(url) === loading) imageLoads.delete(url);
          });
        imageLoads.set(url, loading);
      }
      object = await imageLoads.get(url);
    }
    if (!object || account !== user?.id || photoSerial !== photoGeneration) return;
    if (img.isConnected) img.src = object;
  } catch {
    if (img.isConnected && !img.getAttribute('src')) img.remove();
  }
}

function canManage(post) {
  return !!user && post.canManage;
}
function currentTripView() {
  return [
    tripDate ? (filteredTripDate === tripDate ? filteredTrips : []) : trips,
    {
      filter,
      query,
      date: tripDate,
      loading: listLoading('trips') || (!!tripDate && filteredTripDate !== tripDate),
    },
  ];
}
function updateTripResults() {
  $('#trip-date-help').textContent = tripDateHelp(tripDate);
  $('#trip-date-help').hidden = !tripDate;
  $('#trip-results').innerHTML = loadError
    ? `<div class="notice warning" role="alert"><span>${esc(loadError)}</span><button class="btn secondary" data-action="refresh">Réessayer</button></div>`
    : tripResults(...currentTripView());
}
function updateVisibleResults() {
  if ($('dialog[open]')) return false;
  if (route() === 'trajets' && $('#trip-results')) {
    updateTripResults();
    return true;
  }
  if (['evenements', 'annonces'].includes(route()) && $('#publication-results')) {
    $('#publication-results').innerHTML = loadError
      ? `<p class="notice warning" role="alert">${esc(loadError)}</p><button class="btn secondary" data-action="refresh">Réessayer</button>`
      : listResults(route() === 'evenements' ? 'events' : 'ads');
    loadPhotos();
    return true;
  }
  return false;
}
function removeExpiredPosts() {
  const expired = [...events, ...ads, ...trips, ...filteredTrips].filter((p) => isExpired(p));
  for (const post of expired) {
    for (const button of document.querySelectorAll(`[data-action="detail"][data-id="${post.id}"]`))
      button.closest('.card, .ride-card, .activity-row')?.remove();
  }
  const before = events.length + ads.length + trips.length + filteredTrips.length;
  events = events.filter((p) => !isExpired(p));
  ads = ads.filter((p) => !isExpired(p));
  trips = trips.filter((p) => !isExpired(p));
  filteredTrips = filteredTrips.filter((p) => !isExpired(p));
  if (openPost && isExpired(openPost)) {
    closeModal();
    toast('Cette publication est terminée.');
  }
  return before !== events.length + ads.length + trips.length + filteredTrips.length;
}
let openPost = null;
function render() {
  removeExpiredPosts();
  if (authFormBusy()) return;
  const r = route();
  const displayProfile = user || profilePreview();
  // Native calendars own their confirmation UI. Replacing or refocusing this
  // input during a change (or an in-flight refresh) dismisses that UI on iOS.
  if (
    r === 'trajets' &&
    user &&
    renderedAccount === user.id &&
    document.activeElement?.id === 'trip-date-filter'
  ) {
    updateTripResults();
    return;
  }
  renderedAccount = user?.id || '';
  unmountTrails();
  unmountMessages();
  setTrailAccount(user);
  setMessagingAccount(user, { avatar, loadPhotos, toast, modal, closeModal, openPost: detail });
  $('#app').innerHTML =
    `<header class="topbar"><a href="#/accueil" class="brand" aria-label="Prémeyzel, accueil"><img src="./assets/icon.svg" alt="" width="42" height="42"><span>Prémeyzel<small>ENTRE VOISINS</small></span></a><div class="header-actions">${user ? `<button class="icon-button feedback-button" data-action="feedback" aria-label="Envoyer un retour" title="Un problème ou une idée ?">${icon('flag')}</button><a class="icon-button messages-link" href="#/messages" data-message-link aria-label="Messages">${icon('chat')}<span class="unread-count" data-message-count hidden></span></a>` : ''}<button class="icon-button" data-action="install" aria-label="Installer l’application">${icon('download')}</button><a href="#/${displayProfile ? 'compte' : 'connexion'}" ${displayProfile ? 'data-action="edit-profile"' : ''} class="profile-button" aria-label="${displayProfile ? 'Mon profil · ' + esc(displayProfile.name) : 'Se connecter'}">${displayProfile ? avatar(displayProfile) : `<span class="avatar">${icon('user')}</span>`}<span>${displayProfile ? esc(displayProfile.name.split(/\s+/)[0]) : 'Se connecter'}<small>${user ? roleName(user.role) : displayProfile ? 'Mon profil' : 'Rejoindre le village'}</small></span>${icon('chevron')}</a></div></header>
 <div class="layout"><aside class="sidebar"><nav aria-label="Navigation principale">${navs.map(([key, i, label]) => `<a href="#/${key}" class="nav-item ${r === key ? 'active' : ''}" ${r === key ? 'aria-current="page"' : ''}>${icon(i)}<span>${label}</span></a>`).join('')}</nav><div class="sidebar-divider"></div>${user ? `<a href="#/compte" class="nav-item ${r === 'compte' ? 'active' : ''}">${icon('user')}Mon compte</a><a href="#/messages" class="nav-item ${r === 'messages' ? 'active' : ''}" data-message-link>${icon('chat')}Messages<span class="unread-count" data-message-count hidden></span></a>` : ''}${isAdmin() ? `<a href="#/admin" class="nav-item ${r === 'admin' ? 'active' : ''}">${icon('shield')}Administration</a>` : ''}<div class="sidebar-note">${icon('leaf')}<h3>Un village.<br>Mille petits liens.</h3><p>Des rencontres, des coups de main et des chemins à partager.</p></div><a class="sidebar-footer" href="./confidentialite.html">Vos données personnelles</a><a class="sidebar-footer" href="./conditions.html">Conditions d’utilisation</a><p class="sidebar-footer">Initiative communautaire indépendante<br>Prémeyzel · Bugey Sud</p></aside>
 <main id="main" tabindex="-1">${authConfig() && !authConfig().accountsEnabled ? '<p class="notice warning" role="status">Aperçu de la prochaine version · les inscriptions ne sont pas encore ouvertes.</p>' : ''}${loadError ? `<div class="notice warning" role="alert"><span>${esc(loadError)}</span><button class="btn secondary" data-action="refresh">Réessayer</button></div>` : ''}${!navigator.onLine ? '<p class="notice">Hors connexion · la connexion et les publications nécessitent Internet.</p>' : ''}${page(r)}</main></div>
 <nav class="mobile-nav" aria-label="Navigation mobile">${navs.map(([key, i, label]) => `<a href="#/${key}" ${r === key ? 'aria-current="page"' : ''}>${icon(i)}<span>${key === 'annonces' ? 'Annonces' : key === 'accueil' ? 'Village' : label}</span></a>`).join('')}</nav>`;
  if (r === 'messages' && user) mountMessages($('#messages-app'));
  if (user && r !== 'messages') refreshInbox(false);
  if (r === 'balades')
    mountTrails($('#trails-app'), {
      authorName: firstName(),
      residentMode: true,
      account: user,
      onRequireAuth: () => (location.hash = '#/connexion'),
    });
  mountEmailForm(async (message) => {
    location.hash = takeNotificationDestination() || '#/compte';
    refreshData();
    render();
    if (message) toast(message);
  });
  loadPhotos();
  if (user) syncPushAccount(user);
  // OAuth returns without a hash. Keep its saved destination until auth initialization
  // has consumed it; the initial signed-out shell must not erase that value.
  if (!user && !loading) rememberNotificationDestination();
  openLinkedEvent();
}
function page(r) {
  if (r === 'connexion') return loginPage();
  if (r === 'confidentialite') return privacyPage();
  if (r === 'balades')
    return '<div id="trails-app"><p class="notice">Chargement des parcours…</p></div>';
  if (r === 'compte' && !user && profilePreview())
    return `${title('MON COIN DU VILLAGE', 'Mon profil', '')}${profilePreviewContent()}`;
  if (['trajets', 'annonces', 'compte', 'admin', 'messages'].includes(r) && !user)
    return loginPage();
  if (r === 'trajets') return tripsPage(...currentTripView());
  if (r === 'messages') return '<div id="messages-app"></div>';
  if (r === 'compte') return accountPage();
  if (r === 'admin') return adminPage();
  if (r === 'evenements' || r === 'annonces')
    return listPage(r === 'evenements' ? 'events' : 'ads');
  return homePage();
}
function googleIcon() {
  return '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="#4285F4" d="M21.8 12.2c0-.7-.1-1.4-.2-2.1H12v4h5.5a4.7 4.7 0 0 1-2 3.1v2.6h3.3c1.9-1.8 3-4.4 3-7.6Z"/><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.8-2.2l-3.3-2.6a6.2 6.2 0 0 1-9.2-3.3H2.9v2.7A10.2 10.2 0 0 0 12 22Z"/><path fill="#FBBC05" d="M6.3 13.9a6 6 0 0 1 0-3.8V7.4H2.9a10.1 10.1 0 0 0 0 9.2l3.4-2.7Z"/><path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A9.8 9.8 0 0 0 12 2a10.2 10.2 0 0 0-9.1 5.4l3.4 2.7A6.1 6.1 0 0 1 12 6Z"/></svg>';
}
function loginPage() {
  const config = authConfig(),
    available = config?.accountsEnabled && config?.configured;
  if (user && authMode() !== 'reset') return accountPage();
  return `<section class="auth-layout"><div class="auth-story"><p class="eyebrow">PRÉMEYZEL · ENTRE VOISINS</p><h1>Le village commence<br>avec vous.</h1><p>Un compte pour partager un événement, proposer un coup de main ou faire découvrir votre chemin préféré.</p><div class="auth-art">${villageArt()}</div><div class="auth-benefits"><span>${icon('calendar')}Des occasions de se retrouver</span><span>${icon('tag')}Des choses utiles à partager</span><span>${icon('trail')}Des chemins à découvrir</span></div></div><div class="auth-panel"><span class="auth-symbol">${icon('users')}</span><h2>Bienvenue entre voisins</h2><p>Créez votre compte ou retrouvez-le en quelques instants.</p><div class="social-buttons"><button class="social-button" data-action="sign-in" data-provider="google" ${!available || !config?.providers.google ? 'disabled' : ''}>${googleIcon()}<span>Continuer avec Google</span></button></div>${!config && loading ? loadingPlaceholder('Connexion à votre compte…', 1) : !available ? '<p class="notice soft">Le service de connexion est momentanément indisponible.</p>' : ''}<p id="auth-error" class="form-error" role="alert">${esc(authError)}</p>${emailForm()}<p class="fine">Votre nom accompagne vos publications. Votre adresse e-mail n’est pas affichée aux autres habitants. <a href="./confidentialite.html">En savoir plus</a></p><a class="text-link" href="#/accueil">Continuer la visite sans compte</a><div class="auth-admin"><a href="${API_BASE}/admin" target="_blank" rel="noopener">Accès administrateur existant</a></div></div></section>`;
}
function homePage() {
  return `<section class="hero"><div class="hero-copy"><span class="hero-label">${icon('pin')}AIN · BUGEY SUD</span><h1>La vie est plus belle<br><em>entre voisins.</em></h1>${publish('', 'Partager quelque chose')}<span class="hero-footnote">Bienvenue ${user ? esc(firstName()) : 'à Prémeyzel'} ${icon('sun')}</span></div><div class="hero-art">${villageArt()}<span class="art-caption">Notre coin de nature, notre coin de vie.</span></div></section><div class="quick-links">${[
    ['evenements', 'calendar', 'On se retrouve ?', 'Les rendez-vous du village'],
    ['trajets', 'car', 'On partage le chemin ?', 'Proposer ou chercher un trajet'],
    ['annonces', 'tag', 'Ça peut servir !', 'Donner, louer, prêter, échanger'],
    ['balades', 'trail', 'On prend l’air ?', 'À pied ou à vélo'],
  ]
    .map(
      ([href, i, t, s]) =>
        `<a href="#/${href}" class="quick-link"><span class="quick-icon ${href}">${icon(i)}</span><span><strong>${t}</strong><small>${s}</small></span>${icon('chevron')}</a>`,
    )
    .join(
      '',
    )}</div><div class="section-heading"><div><h2>Les rendez-vous du village</h2><p>Des occasions de se retrouver.</p></div><a class="text-link" href="#/evenements">Voir l’agenda</a></div>${
    listLoading('events')
      ? loadingPlaceholder('Chargement de l’agenda…')
      : events.length
        ? `<div class="event-grid">${events
            .slice(0, 3)
            .map((p) => postCard(p))
            .join('')}</div>`
        : empty('L’agenda attend vos idées', 'Proposez le prochain rendez-vous entre voisins.')
  }`;
}
function postCard(p) {
  const event = p.kind === 'events';
  return `<article class="card ${event ? 'event-card' : 'ad-card'}"><button class="card-image" data-action="detail" data-id="${p.id}" aria-label="Voir ${esc(p.title)}">${visual(p, p.kind)}<span class="image-badge">${badge(p.category)}</span></button><div class="card-body">${!event && p.category !== 'À donner' ? `<div class="price">${esc(p.price || 'À convenir')}</div>` : ''}<h3><button class="title-button" data-action="detail" data-id="${p.id}">${esc(p.title)}</button></h3>${event ? `<p class="meta">${icon('calendar')}${dateText(p.date)} · ${p.date.includes('T') ? esc(p.date.split('T')[1]) : 'Horaire à préciser'}</p>` : `<p class="ad-excerpt">${esc(p.description)}</p>`}<p class="meta">${icon('pin')}${esc(p.location)}</p><div class="card-footer"><span class="author">${esc(p.authorName || 'Un habitant')}${p.mine ? ' · Vous' : ''}</span>${event ? `<span class="availability">${p.capacity ? Math.max(0, p.capacity - p.used) + ' places libres' : 'Ouvert à tous'}</span>` : canManage(p) ? badge('Gérer', 'plain') : ''}</div></div></article>`;
}
function listResults(kind) {
  const source = kind === 'events' ? events : ads,
    posts = source.filter(
      (p) =>
        (filter === 'Tout' || p.category === filter) &&
        normalizeSearch(`${p.title} ${p.description} ${p.authorName}`).includes(
          normalizeSearch(query),
        ),
    );
  return `<p class="results-count" role="status">${listLoading(kind) ? 'Chargement…' : posts.length + ' publication' + (posts.length > 1 ? 's' : '')}</p>${listLoading(kind) ? loadingPlaceholder('Chargement des publications…') : posts.length ? `<div class="${kind === 'events' ? 'event' : 'ad'}-grid">${posts.map(postCard).join('')}</div>` : normalizeSearch(query) || filter !== 'Tout' ? `<div class="empty">${icon('search')}<h3>Aucune publication ne correspond</h3><p>Essayez un autre mot ou retirez les filtres.</p><button class="btn secondary" data-action="reset-search">Effacer la recherche et les filtres</button></div>` : empty('À vous de commencer', 'La prochaine bonne idée peut être la vôtre.')}`;
}
function listPage(kind) {
  return `${kind === 'events' ? title('SE RETROUVER', 'Les rendez-vous du village', '', publish(kind, 'Proposer un événement')) : title('ÇA PEUT SERVIR', 'Les petites annonces', '', publish(kind, 'Déposer une annonce'))}<label class="search-box">${icon('search')}<span class="sr-only">Rechercher</span><input id="search" type="search" placeholder="Rechercher…" value="${esc(query)}"></label><div class="filters">${['Tout', ...(kind === 'events' ? EVENT_CATEGORIES : AD_CATEGORIES)].map((value) => `<button class="chip ${filter === value ? 'selected' : ''}" data-action="filter" data-value="${esc(value)}" aria-pressed="${filter === value}">${value}</button>`).join('')}</div><div id="publication-results">${listResults(kind)}</div>`;
}
function accountPage() {
  return `${title('MON COIN DU VILLAGE', 'Bonjour ' + esc(firstName()), '')}<section class="account-card"><div><h2>${esc(user.name)}</h2>${badge(roleName(user.role))}</div><button class="btn secondary" data-action="sign-out">${icon('logout')}Me déconnecter</button></section>${profileSection()}${pushSettings()}${hasLegacyTrails() ? '<section class="activity-section"><h2>Vos parcours du pilote</h2><p>Rattachez les parcours créés avec ce navigateur à votre compte pour les gérer aussi depuis vos autres appareils.</p><button class="btn secondary" data-action="claim-trails">Rattacher mes anciens parcours</button></section>' : ''}<section class="activity-section"><div class="section-heading"><h2>Mes publications</h2>${publish('', 'Publier')}</div>${
    [...events, ...ads, ...trips]
      .filter((p) => p.mine)
      .map(
        (p) =>
          `<div class="activity-row"><div><strong>${esc(p.title)}</strong><span>${p.kind === 'events' ? 'Événement' : p.kind === 'trips' ? 'Trajet' : 'Annonce'}</span></div><button class="btn secondary" data-action="detail" data-id="${p.id}">Gérer</button></div>`,
      )
      .join('') ||
    (neededLists().some(listLoading)
      ? loadingPlaceholder('Chargement des publications…')
      : '<p>Aucune publication pour le moment.</p>')
  }<p><a href="#/balades" class="text-link">Retrouver et gérer mes parcours</a></p></section>${isAdmin() ? '<a class="btn primary" href="#/admin">Administrer le village</a>' : ''}`;
}
function profileSection() {
  return `<section class="activity-section profile-section" aria-labelledby="profile-heading"><div class="section-heading"><div><h2 id="profile-heading">Mon profil</h2></div><button class="btn secondary" data-action="edit-profile">${icon('edit')}Modifier mon profil</button></div><div class="profile-summary">${avatar(user, 'large')}<div><strong>${esc(user.name)}</strong><p>Votre photo est visible par les habitants connectés.</p></div></div><a class="text-link" href="#/messages">${icon('chat')}Retrouver mes messages</a></section>`;
}
function profilePreviewContent(waiting = false) {
  const saved = profilePreview();
  return `<div class="profile-summary">${avatar(saved, 'large')}<strong>${esc(saved?.name || '')}</strong></div><p role="status">${navigator.onLine ? 'Vérification de votre connexion…' : 'Reconnectez-vous à Internet pour modifier votre profil.'}</p><button class="btn secondary" data-action="edit-profile" ${waiting && navigator.onLine ? 'hidden' : ''}>${waiting ? 'Réessayer' : 'Ouvrir les réglages du profil'}</button>`;
}
function profileDialog() {
  ++detailRequest;
  // Use the verified account already in memory; saves still check its revision.
  if (!user && profilePreview()) {
    modal('Mon profil', `<div id="pending-profile">${profilePreviewContent(true)}</div>`);
    if (navigator.onLine) {
      if (authConfig()) refreshData(false);
      else initializeResidentSession();
    }
    return;
  }
  if (!user) {
    location.hash = '#/connexion';
    return;
  }
  profileDraft = { photo: user.photo, busy: false, request: 0 };
  modal(
    'Modifier mon profil',
    `<form id="profile-form" data-revision="${user.revision}"><label>Prénom et nom<input name="name" autocomplete="name" maxlength="100" value="${esc(user.name)}" aria-describedby="profile-name-help" required></label><p class="field-help" id="profile-name-help">Votre prénom accompagne vos prochaines publications.</p><div class="profile-photo-field"><div id="profile-photo-preview">${avatar(user, 'large')}</div><div><label>Photo de profil (facultative)<input id="profile-photo" type="file" accept="image/jpeg,image/png,image/webp"></label><p id="profile-photo-status" class="field-help" role="status">JPEG, PNG ou WebP · 10 Mo maximum. La photo est recadrée au centre.</p><button class="text-link" type="button" data-action="remove-avatar" ${user.photo ? '' : 'hidden'}>Retirer la photo</button></div></div><p class="notice soft">Sans photo, votre initiale s’affiche. Votre photo est visible par les habitants connectés.</p><p><a class="text-link" href="#/compte" data-action="close">Tous les réglages de mon compte</a></p>${formError()}<div class="form-footer"><button class="btn secondary" type="button" data-action="close">Annuler</button><button class="btn primary" type="submit">Enregistrer mon profil</button></div></form>`,
  );
}
function adminPage() {
  if (!isAdmin()) return empty('Accès réservé', 'Cette page est réservée aux administrateurs.');
  return `${title('PRENDRE SOIN DU VILLAGE', 'Administration', 'Gérez les publications et les rôles des habitants.')}<div class="admin-stats">${[
    [events.length, 'Événements'],
    [ads.length, 'Annonces'],
    [trips.length, 'Trajets'],
    [members.length, 'Comptes'],
  ]
    .map(([n, l]) => `<div><strong>${n}</strong><span>${l}</span></div>`)
    .join(
      '',
    )}</div><section class="activity-section"><div class="section-heading"><div><h2>Comptes et rôles</h2><p>Chaque nouvel inscrit est habitant. Le compte propriétaire reste protégé.</p></div><button class="btn secondary" data-action="refresh">Actualiser</button></div><div class="member-list">${listLoading('members') ? loadingPlaceholder('Chargement des comptes…') : members.map((m) => `<article class="member-row">${avatar(m)}<div class="member-identity"><h3>${esc(m.name)}</h3><p>${esc(m.email)}</p></div>${badge(roleName(m.role), m.role === 'member' ? 'plain' : '')}${m.role === 'owner' ? '<span class="role-protected">Compte protégé</span>' : m.id === user.id ? '<span class="role-protected">Votre compte</span>' : `<button class="btn secondary small" data-action="change-role" data-id="${esc(m.id)}">${m.role === 'admin' ? 'Retirer le rôle admin' : 'Nommer admin'}</button>`}</article>`).join('') || '<p>Aucun compte à afficher pour le moment.</p>'}</div></section><section class="activity-section"><h2>Publications</h2><p><a href="#/balades" class="btn secondary">Gérer les parcours</a></p>${[...events, ...ads, ...trips].map((p) => `<div class="activity-row"><div><strong>${esc(p.title)}</strong><span>${p.kind === 'events' ? 'Événement' : p.kind === 'trips' ? 'Trajet' : 'Annonce'} · ${esc(p.authorName)}</span></div><button class="btn secondary" data-action="detail" data-id="${p.id}">Modifier ou retirer</button></div>`).join('') || '<p>Les publications des habitants apparaîtront ici.</p>'}</section>`;
}
function privacyPage() {
  return `${title('EN CONFIANCE', 'Vos données personnelles', 'Les informations utilisées par l’application.')}<article class="privacy-copy"><p>Consultez la <a href="./confidentialite.html">politique de confidentialité</a> pour connaître les données utilisées, leur visibilité, leur conservation et les modalités de demande de suppression.</p><p>Contact : <a href="mailto:marsupil@gmail.com">marsupil@gmail.com</a>.</p></article>`;
}
function modal(heading, content, wide = false, post = null) {
  openPost = post;
  if (post) scheduleTripExpiry();
  detailRequest++;
  focusBeforeDialog = document.activeElement;
  $('#modal-root').innerHTML =
    `<dialog class="modal ${wide ? 'wide' : ''}" aria-labelledby="dialog-title"><header class="modal-header"><h2 id="dialog-title">${heading}</h2><button class="icon-button" data-action="close" aria-label="Fermer">${icon('close')}</button></header><div class="modal-body">${content}</div></dialog>`;
  const d = $('dialog');
  d.showModal();
  d.addEventListener('cancel', (e) => {
    e.preventDefault();
    closeModal();
  });
  loadPhotos();
}
function closeModal(clearLink = true) {
  detailRequest++;
  if (clearLink && linkedEvent && notificationDestination(location.hash) === linkedEvent) {
    history.replaceState(null, '', '#/evenements');
    linkedEvent = '';
  }
  draft = null;
  profileDraft = null;
  openPost = null;
  const d = $('dialog');
  if (d) d.close();
  $('#modal-root').replaceChildren();
  if (focusBeforeDialog?.isConnected) focusBeforeDialog.focus();
}
const formError = () => '<p class="form-error" role="alert" tabindex="-1"></p>';
function selectField(label, name, values, value) {
  return `<label><span class="field-label">${label}</span><span class="select-control"><select name="${name}">${values.map((v) => `<option ${v === value ? 'selected' : ''}>${v}</option>`).join('')}</select><span class="select-value" aria-hidden="true">${esc(value || values[0])}</span></span></label>`;
}
async function detail(id, expectedHash = '') {
  const serial = ++detailRequest;
  const onDate = !expectedHash && route() === 'trajets' ? tripDate : '';
  const p = await request(
    'posts/' + encodeURIComponent(id) + (onDate ? '?date=' + encodeURIComponent(onDate) : ''),
  );
  if (serial !== detailRequest || (expectedHash && location.hash !== expectedHash)) return;
  if (isExpired(p)) throw new Error('Cette publication est terminée.');
  if (expectedHash && p.kind !== 'events') throw new Error('Cet événement n’est plus disponible.');
  if (p.kind === 'trips') {
    modal(
      esc(p.title),
      `${tripDetail(p, onDate)}${p.canContact ? `<button class="btn primary" data-action="contact" data-id="${p.id}">${icon('chat')}Contacter ${esc(p.authorName || 'l’auteur')}</button>` : ''}${canManage(p) ? `<div class="management"><button class="text-link" data-action="edit" data-id="${p.id}">${icon('edit')}Modifier</button><button class="text-link danger" data-action="delete" data-id="${p.id}">${icon('trash')}Supprimer</button></div>` : ''}`,
      false,
      p,
    );
    return;
  }
  let extra = '';
  if (p.kind === 'events') {
    extra = `<div class="detail-facts"><span>${icon('calendar')}${dateText(p.date)} · ${p.date.split('T')[1] || 'Horaire à préciser'}</span><span>${icon('users')}${p.used}${p.capacity ? ' / ' + p.capacity : ''} personnes inscrites</span></div>`;
    if (p.participants)
      extra += `<section class="booking-box"><h3>Participants</h3>${p.participants.map((r) => `<div class="participant"><span>${esc(r.name)} · ${r.count} personne(s)</span>${badge(r.status === 'confirmed' ? 'Confirmé' : 'Liste d’attente', r.status === 'waiting' ? 'amber' : '')}</div>`).join('') || '<p>Aucune inscription.</p>'}</section>`;
    if (p.registration)
      extra += `<section class="booking-box"><h3>Votre inscription</h3><p>${p.registration.count} personne(s) · ${badge(p.registration.status === 'confirmed' ? 'Confirmé' : 'Liste d’attente', p.registration.status === 'waiting' ? 'amber' : '')}</p><button class="btn secondary" data-action="cancel-registration" data-id="${p.id}">Annuler mon inscription</button></section>`;
    else if (user)
      extra += `<form id="registration-form" data-id="${p.id}" class="booking-box"><h3>On vous garde une place ?</h3><p>Si les places manquent, votre groupe rejoint la liste d’attente.</p><div class="inline-form"><label>Nombre de personnes<input type="number" name="count" value="1" min="1" max="${Math.min(p.capacity || 50, 50)}" required></label><button class="btn primary" type="submit">M’inscrire</button></div>${formError()}</form>`;
    else
      extra += `<a class="btn primary" href="#/connexion?next=${encodeURIComponent('#/evenements?event=' + p.id)}">Me connecter pour participer</a>`;
  } else if (p.category !== 'À donner')
    extra = `<p class="detail-price">${esc(p.price || 'À convenir')}</p>`;
  modal(
    esc(p.title),
    `<div class="detail-art">${visual(p, p.kind)}</div><div class="detail-top">${badge(p.category)}<span class="author">${esc(p.authorName || 'Un habitant')}</span></div><p class="detail-description">${esc(p.description)}</p><p class="meta">${icon('pin')}${esc(p.location)}</p>${p.contact ? `<section class="booking-box"><h3>Pour prendre contact</h3><p class="contact-text">${esc(p.contact)}</p></section>` : ''}${extra}${p.canContact ? `<button class="btn primary" data-action="contact" data-id="${p.id}">${icon('chat')}Contacter ${esc(p.authorName || 'l’auteur')}</button>` : ''}${canManage(p) ? `<div class="management"><button class="text-link" data-action="edit" data-id="${p.id}">${icon('edit')}Modifier</button><button class="text-link danger" data-action="delete" data-id="${p.id}">${icon('trash')}Supprimer</button></div>` : ''}`,
    true,
    p,
  );
}
async function openLinkedEvent() {
  const hash = notificationDestination(location.hash);
  if (listLoading('events') || !hash.startsWith('#/evenements?event=')) return;
  if (linkedEvent === hash) return;
  linkedEvent = hash;
  const expected = location.hash;
  try {
    await detail(new URLSearchParams(hash.split('?')[1]).get('event'), expected);
  } catch (error) {
    if (location.hash !== expected || isSessionChange(error)) return;
    modal(
      'Événement indisponible',
      `<p role="alert">${esc(error.message)}</p><a class="btn secondary" href="#/evenements">Voir les événements</a>`,
    );
  }
}
async function compose(kind, id) {
  if (!user) {
    closeModal();
    location.hash = '#/connexion';
    return;
  }
  if (kind === 'trails') {
    closeModal();
    requestTrailCompose();
    location.hash = '#/balades';
    return;
  }
  if (!kind && !id) {
    modal(
      'Qu’aimeriez-vous partager ?',
      `<div class="compose-choices">${[
        ['events', 'calendar', 'Un événement'],
        ['trips', 'car', 'Un trajet'],
        ['ads', 'tag', 'Une petite annonce'],
        ['trails', 'trail', 'Une balade'],
      ]
        .map(
          ([k, i, l]) =>
            `<button data-action="compose" data-kind="${k}">${icon(i)}<strong>${l}</strong></button>`,
        )
        .join('')}</div>`,
    );
    return;
  }
  const serial = ++detailRequest;
  const p = id ? await request('posts/' + id) : {};
  if (serial !== detailRequest) return;
  kind = p.kind || kind;
  if (id && !canManage(p)) throw new Error('Vous ne pouvez pas modifier cette publication.');
  if (kind === 'trips') {
    modal(
      id ? 'Modifier le trajet' : 'Publier un trajet',
      `<form id="post-form" class="ride-form"><p class="fine">Partagé par ${esc(p.authorName || firstName())} · Visible par les habitants connectés</p>${tripFields(p)}${formError()}<div class="form-footer"><button type="button" class="btn secondary" data-action="close">Annuler</button><button type="submit" class="btn primary">${id ? 'Enregistrer' : 'Publier le trajet'}</button></div></form>`,
    );
    draft = { id: p.id || crypto.randomUUID(), kind, revision: p.revision, busy: false };
    return;
  }
  const category = p.category || (kind === 'events' ? 'Rencontre' : 'À donner');
  const fields =
    kind === 'events'
      ? `${selectField('Type de rendez-vous', 'category', EVENT_CATEGORIES, category)}<div class="form-grid"><label>Date<input type="date" name="date" value="${esc(p.date?.slice(0, 10) || '')}" required></label><label>Heure (facultative)<input type="time" name="eventTime" value="${esc(p.date?.split('T')[1] || '')}"></label><label>Capacité (0 = sans limite)<input type="number" name="capacity" min="0" max="500" value="${p.capacity ?? 0}" required></label></div>`
      : `<div class="form-grid">${selectField('Catégorie', 'category', AD_CATEGORIES, category)}<label>Prix, budget ou contrepartie (facultatif)<input name="price" value="${esc(p.price || '')}" maxlength="80" placeholder="Gratuit, 15 € / jour, troc…"></label><label>Visible jusqu’au (facultatif)<input type="date" name="expiresOn" value="${esc(p.expiresOn || '')}"></label></div><p class="fine">L’annonce sera masquée après cette date, à l’heure de Prémeyzel. Sans date, elle reste visible jusqu’à son retrait.</p>`;
  modal(
    id
      ? 'Modifier la publication'
      : kind === 'events'
        ? 'Proposer un événement'
        : 'Déposer une annonce',
    `<form id="post-form"><p class="fine">Partagé par ${esc(p.authorName || firstName())} · ${kind === 'events' ? 'Visible par tous' : 'Visible par les habitants connectés'}</p><label>Titre<input name="title" value="${esc(p.title || '')}" required minlength="4" maxlength="100"></label>${fields}<label>Lieu<input name="location" value="${esc(p.location || 'Prémeyzel')}" required maxlength="120"></label><label>Description (facultative)<textarea name="description" rows="4" maxlength="2000">${esc(p.description || '')}</textarea></label><label>Comment vous contacter (facultatif)<input name="contact" value="${esc(p.contact || '')}" maxlength="240" placeholder="Le moyen de contact que vous souhaitez partager"></label><p class="fine">Ces coordonnées seront visibles avec votre publication. Les habitants peuvent aussi vous écrire via la messagerie de l’application.</p><fieldset class="photo-editor"><legend>Photo (facultative)</legend><div id="photo-preview" class="photo-preview">${visual({ ...p, category }, kind)}</div><label class="photo-file-label">Ajouter ou remplacer une photo<input type="file" id="post-photo" accept="image/jpeg,image/png,image/webp"></label><button class="btn secondary" type="button" data-action="remove-photo" ${p.photo ? '' : 'hidden'}>Retirer la photo</button><p class="fine">JPEG, PNG ou WebP · 10 Mo maximum. Sans photo, l’illustration correspond à la catégorie choisie.</p><p id="photo-status" role="status"></p></fieldset>${formError()}<div class="form-footer"><button type="button" class="btn secondary" data-action="close">Annuler</button><button type="submit" class="btn primary">${id ? 'Enregistrer' : 'Publier pour le village'}</button></div></form>`,
    true,
  );
  draft = {
    id: p.id || crypto.randomUUID(),
    kind,
    revision: p.revision,
    category,
    photo: p.photo || null,
    busy: false,
    request: 0,
  };
}
async function removeDialog(id) {
  const serial = ++detailRequest;
  const p = await request('posts/' + id);
  if (serial !== detailRequest) return;
  if (!canManage(p)) throw new Error('Cette action n’est pas autorisée.');
  modal(
    'Supprimer cette publication ?',
    `<p><strong>${esc(p.title)}</strong></p><p>Elle ne sera plus visible dans l’application.${p.kind === 'events' ? ' Les inscriptions seront annulées.' : ''}</p><form id="delete-form" data-id="${p.id}" data-revision="${p.revision}">${formError()}<div class="form-footer"><button class="btn secondary" type="button" data-action="close">Conserver</button><button class="btn danger-fill" type="submit">Confirmer la suppression</button></div></form>`,
  );
}
function roleDialog(id) {
  const member = members.find((m) => m.id === id);
  if (!member) return;
  const newRole = member.role === 'admin' ? 'member' : 'admin';
  modal(
    newRole === 'admin' ? 'Nommer administrateur ?' : 'Retirer le rôle administrateur ?',
    `<p><strong>${esc(member.name)}</strong> · ${esc(member.email)}</p><p>${newRole === 'admin' ? 'Cette personne pourra modifier ou retirer toutes les publications et attribuer des rôles administrateurs.' : 'Cette personne pourra gérer uniquement ses propres publications.'}</p><form id="role-form" data-id="${esc(member.id)}" data-role="${newRole}" data-revision="${member.revision}">${formError()}<div class="form-footer"><button class="btn secondary" type="button" data-action="close">Annuler</button><button class="btn primary" type="submit">Confirmer le changement</button></div></form>`,
  );
}
function clearSessionUI() {
  clearFeedbackDraft();
  clearProfilePreview();
  user = null;
  loadedLists.clear();
  listUpdated.clear();
  listRequests.clear();
  events = [];
  ads = [];
  trips = [];
  tripDate = '';
  filteredTripDate = '';
  filteredTrips = [];
  clearTimeout(tripExpiryTimer);
  members = [];
  clearPhotos();
  closeModal(false);
  linkedEvent = '';
  setMessagingAccount(null, { avatar, loadPhotos, toast, modal, closeModal, openPost: detail });
  setTrailAccount(null);
  unmountTrails();
}
function scheduleTripExpiry() {
  clearTimeout(tripExpiryTimer);
  const next = Math.min(
    ...[...events, ...ads, ...trips, ...filteredTrips, ...(openPost ? [openPost] : [])].map(
      expiryTime,
    ),
  );
  if (!Number.isFinite(next)) return;
  tripExpiryTimer = setTimeout(
    () => {
      removeExpiredPosts();
      scheduleTripExpiry();
      if (!hasActiveInput()) render();
      refreshData(!hasActiveInput());
    },
    Math.max(50, Math.min(2147483647, next - Date.now() + 50)),
  );
}
function refreshData(redraw = true, force = true) {
  const serial = sessionGeneration();
  if (refreshing?.serial === serial && refreshing.page === route()) {
    refreshing.redraw ||= redraw;
    return refreshing.promise;
  }
  const job = { serial, redraw, date: tripDate, page: route() };
  refreshing = job;
  job.promise = (async () => {
    try {
      const next = await currentAccount();
      if (serial !== sessionGeneration()) return;
      const previous = user?.id;
      const changed = (previous || profilePreview()?.id) !== next?.id;
      if (changed) clearSessionUI();
      user = next;
      rememberProfile(user);
      if (user && $('#pending-profile')) {
        render();
        profileDialog();
      }
      if (!user && changed) render();
      // Make the account and its photo available before unrelated lists finish.
      if (previous !== user?.id && job.redraw && !hasActiveInput()) render();
      job.date = tripDate;
      const kinds = neededLists(job.page);
      const results = await Promise.allSettled([
        ...kinds.map(async (kind) => {
          if (!force && Date.now() - (listUpdated.get(kind) || 0) < 30000) return;
          try {
            const rows = await fetchList(kind);
            if (serial !== sessionGeneration()) return;
            if (kind === 'events') events = rows.sort((a, b) => a.date.localeCompare(b.date));
            if (kind === 'ads') ads = rows;
            if (kind === 'trips') trips = rows;
            if (kind === 'members') members = rows;
            listUpdated.set(kind, Date.now());
          } finally {
            if (serial === sessionGeneration()) loadedLists.add(kind);
          }
        }),
        (async () => {
          if (!user || !job.date || job.page !== 'trajets') return;
          const rows = await allPages(
            'posts?kind=trips&date=' + encodeURIComponent(job.date),
            'posts',
          );
          if (serial === sessionGeneration() && job.date === tripDate) {
            filteredTrips = rows;
            filteredTripDate = job.date;
          }
        })(),
      ]);
      if (serial !== sessionGeneration()) return;
      if (job.date === tripDate && filteredTripDate !== job.date) {
        filteredTrips = [];
        filteredTripDate = job.date;
      }
      const failed = results.find((r) => r.status === 'rejected');
      if (refreshing === job)
        loadError = failed && authConfig()?.accountsEnabled ? failed.reason.message : '';
    } catch (error) {
      if (serial === sessionGeneration() && !isSessionChange(error)) {
        if (error.status === 401 || error.status === 403) {
          clearSessionUI();
          render();
        }
        if (refreshing === job) loadError = error.message;
        const pending = $('#pending-profile [role="status"]');
        if (pending) {
          pending.textContent = error.message;
          $('#pending-profile button').hidden = false;
        }
      }
    } finally {
      if (refreshing === job) {
        refreshing = null;
        if (serial === sessionGeneration()) {
          loading = false;
          scheduleTripExpiry();
          if (job.date !== tripDate) refreshData(job.redraw);
          if (job.redraw) {
            if (hasActiveInput()) updateVisibleResults();
            else if (route() !== 'balades') render();
          }
        }
      }
    }
  })();
  return job.promise;
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-action]');
  if (!b) return;
  const { action, id, kind, value, provider } = b.dataset;
  try {
    if (action === 'close') closeModal();
    if (action === 'sign-in') {
      b.disabled = true;
      try {
        await signIn(provider);
      } finally {
        b.disabled = false;
      }
    }
    if (action === 'sign-out') {
      b.disabled = true;
      await disconnectPush(true);
      await signOut();
      clearSessionUI();
      render();
      location.hash = '#/connexion';
      await refreshData();
    }
    if (action === 'compose') await compose(kind);
    if (action === 'detail') await detail(id);
    if (action === 'edit') await compose('', id);
    if (action === 'delete') await removeDialog(id);
    if (action === 'change-role') roleDialog(id);
    if (action === 'edit-profile') {
      e.preventDefault();
      profileDialog();
    }
    if (action === 'feedback') openFeedback(user, route(), { modal, refreshInbox });
    if (action === 'contact') {
      b.disabled = true;
      await openContact({ postId: id });
    }
    if (action === 'remove-avatar' && profileDraft) {
      profileDraft.request++;
      profileDraft.photo = null;
      profileDraft.busy = false;
      $('#profile-photo-preview').innerHTML = avatar({ name: user.name }, 'large');
      $('#profile-photo').value = '';
      $('#profile-photo-status').textContent = 'Votre initiale sera affichée.';
      $('#profile-form [type="submit"]').disabled = false;
      b.hidden = true;
    }
    if (action === 'filter') {
      filter = value;
      render();
      Array.from(document.querySelectorAll('[data-action="filter"]'))
        .find((button) => button.dataset.value === value)
        ?.focus({ preventScroll: true });
    }
    if (action === 'reset-search') {
      query = '';
      filter = 'Tout';
      tripDate = '';
      filteredTripDate = '';
      filteredTrips = [];
      render();
      $('#search')?.focus({ preventScroll: true });
    }
    if (action === 'clear-trip-date') {
      tripDate = '';
      filteredTripDate = '';
      filteredTrips = [];
      render();
      $('[data-action="clear-trip-date"]')?.focus({ preventScroll: true });
    }
    if (action === 'refresh') await refreshData();
    if (action === 'cancel-registration') {
      b.disabled = true;
      await request('posts/' + id + '/registrations', { method: 'DELETE' });
      await refreshData();
      await detail(id);
    }
    if (action === 'claim-trails') {
      b.disabled = true;
      const result = await claimLegacyTrails();
      render();
      toast(result.claimed + ' parcours rattaché(s) à votre compte.');
    }
    if (action === 'remove-photo' && draft) {
      draft.request++;
      draft.photo = null;
      draft.busy = false;
      $('#photo-preview').innerHTML = visual(draft, draft.kind);
      b.hidden = true;
      $('#post-photo').value = '';
      $('#photo-status').textContent = `Illustration de la catégorie « ${draft.category} »`;
      $('#post-form [type="submit"]').disabled = false;
    }
    if (action === 'install') {
      if (installPrompt) {
        await installPrompt.prompt();
        installPrompt = null;
      } else
        modal(
          'Le village à portée de main',
          '<p>Sur iPhone, ouvrez le menu Partager de Safari, puis « Sur l’écran d’accueil ». Sur Android, utilisez « Installer l’application » dans le menu de votre navigateur.</p>',
        );
    }
  } catch (error) {
    b.disabled = false;
    const target = $('.modal .form-error') || $('#auth-error');
    if (target) target.textContent = error.message;
    else toast(error.message);
  }
});
document.addEventListener('submit', async (e) => {
  const form = e.target;
  if (
    !['post-form', 'registration-form', 'delete-form', 'role-form', 'profile-form'].includes(
      form.id,
    )
  )
    return;
  e.preventDefault();
  const button = form.querySelector('[type="submit"]'),
    error = form.querySelector('.form-error');
  if (form.dataset.saving || draft?.busy || profileDraft?.busy) return;
  form.dataset.saving = 'true';
  button.disabled = true;
  error.textContent = '';
  const formData = new FormData(form),
    data = Object.fromEntries(formData);
  const fields = [...form.elements].filter(
    (field) => field !== button && field.dataset.action !== 'close',
  );
  const disabled = fields.map((field) => field.disabled);
  fields.forEach((field) => {
    field.disabled = true;
  });
  const finish = (message) => {
    const current = form.isConnected;
    if (current) closeModal();
    toast(message);
    return current;
  };
  try {
    let detailId = null;
    if (form.id === 'profile-form') {
      user = (
        await request('me', {
          method: 'PATCH',
          body: {
            name: data.name,
            photo: profileDraft?.photo ?? null,
            revision: Number(form.dataset.revision),
          },
        })
      ).user;
      clearPhotos();
      clearProfilePreview();
      rememberProfile(user);
      finish('Votre profil a été enregistré.');
    }
    if (form.id === 'post-form') {
      const currentDraft = draft;
      if (!currentDraft) return;
      const body = { ...data, ...currentDraft };
      if (body.kind === 'events') {
        body.date = data.date + (data.eventTime ? 'T' + data.eventTime : '');
        body.capacity = Number(data.capacity);
      }
      if (body.kind === 'trips') Object.assign(body, tripInput(formData));
      await request(currentDraft.revision ? 'posts/' + currentDraft.id : 'posts', {
        method: currentDraft.revision ? 'PATCH' : 'POST',
        body,
      });
      if (finish('Publication enregistrée pour le village.')) {
        location.hash =
          currentDraft.kind === 'events'
            ? '#/evenements'
            : currentDraft.kind === 'trips'
              ? '#/trajets'
              : '#/annonces';
        query = '';
        filter = 'Tout';
      }
    }
    if (form.id === 'registration-form') {
      await request('posts/' + form.dataset.id + '/registrations', {
        method: 'POST',
        body: { count: Number(data.count) },
      });
      if (finish('Votre inscription a été enregistrée.')) detailId = form.dataset.id;
    }
    if (form.id === 'delete-form') {
      await request('posts/' + form.dataset.id, {
        method: 'DELETE',
        body: { revision: Number(form.dataset.revision) },
      });
      finish('Publication retirée.');
    }
    if (form.id === 'role-form') {
      await request('admin/users/' + encodeURIComponent(form.dataset.id), {
        method: 'PATCH',
        body: { role: form.dataset.role, revision: Number(form.dataset.revision) },
      });
      finish('Rôle mis à jour.');
    }
    const serial = detailRequest;
    await refreshData(!hasActiveInput());
    if (detailId && serial === detailRequest) await detail(detailId);
  } catch (err) {
    if (form.isConnected) {
      error.textContent = err.message;
      error.focus();
      button.disabled = false;
    } else if (!isSessionChange(err)) toast(err.message);
  } finally {
    delete form.dataset.saving;
    fields.forEach((field, index) => {
      field.disabled = disabled[index];
    });
  }
});
document.addEventListener('change', async (e) => {
  if (e.target.id === 'trip-date-filter') {
    tripDate = e.target.value;
    filteredTripDate = '';
    filteredTrips = [];
    render();
    await refreshData();
    return;
  }
  if (e.target.closest('.ride-form')) updateTripForm(e.target.form);
  if (e.target instanceof HTMLSelectElement) {
    const display = e.target.parentElement.querySelector('.select-value');
    if (display) display.textContent = e.target.selectedOptions[0]?.textContent || '';
  }
  if (e.target.name === 'category' && e.target.form?.id === 'post-form' && draft) {
    draft.category = e.target.value;
    if (!draft.photo) {
      $('#photo-preview').innerHTML = visual(draft, draft.kind);
      if (!draft.busy)
        $('#photo-status').textContent = `Illustration de la catégorie « ${draft.category} »`;
    }
  }
  if (e.target.id === 'profile-photo' && profileDraft) {
    const current = profileDraft,
      file = e.target.files?.[0];
    if (!file) return;
    const serial = ++current.request;
    current.busy = true;
    $('#profile-form [type="submit"]').disabled = true;
    $('#profile-photo-status').textContent = 'Préparation de la photo…';
    try {
      const photo = await preparePhoto(file, { maxDimension: 512, square: true });
      if (profileDraft !== current || serial !== current.request) return;
      current.photo = photo;
      $('#profile-photo-preview').innerHTML = avatar({ name: user.name, photo }, 'large');
      $('[data-action="remove-avatar"]').hidden = false;
      $('#profile-photo-status').textContent = 'Votre photo est prête.';
    } catch (error) {
      if (profileDraft === current && serial === current.request)
        $('#profile-photo-status').textContent = error.message;
    } finally {
      if (profileDraft === current && serial === current.request) {
        current.busy = false;
        $('#profile-form [type="submit"]').disabled = false;
        e.target.value = '';
      }
    }
    return;
  }
  if (e.target.id !== 'post-photo' || !draft) return;
  const currentDraft = draft,
    file = e.target.files?.[0];
  if (!file) return;
  const requestId = ++draft.request;
  draft.busy = true;
  $('#post-form [type="submit"]').disabled = true;
  $('#photo-status').textContent = 'Préparation de la photo…';
  try {
    const photo = await preparePhoto(file);
    if (draft !== currentDraft || requestId !== draft.request) return;
    draft.photo = photo;
    $('#photo-preview').innerHTML = visual(draft, draft.kind);
    $('[data-action="remove-photo"]').hidden = false;
    $('#photo-status').textContent = 'Votre photo est prête.';
  } catch (error) {
    if (draft === currentDraft) $('#photo-status').textContent = error.message;
  } finally {
    if (draft === currentDraft && requestId === draft.request) {
      draft.busy = false;
      $('#post-form [type="submit"]').disabled = false;
      e.target.value = '';
    }
  }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'search') {
    const cursor = e.target.selectionStart;
    query = e.target.value;
    if (updateVisibleResults()) return;
    render();
    $('#search')?.focus();
    try {
      $('#search').setSelectionRange(cursor, cursor);
    } catch {}
  }
});
document.addEventListener(
  'pointerdown',
  (e) => {
    if (e.button === 0 && e.target instanceof HTMLSelectElement)
      e.target.dataset.pointerFocus = 'true';
  },
  true,
);
document.addEventListener(
  'keydown',
  (e) => {
    if (!['Shift', 'Control', 'Alt', 'Meta'].includes(e.key))
      document
        .querySelectorAll('select[data-pointer-focus]')
        .forEach((s) => delete s.dataset.pointerFocus);
  },
  true,
);
document.addEventListener(
  'focusout',
  (e) => {
    if (e.target instanceof HTMLSelectElement) delete e.target.dataset.pointerFocus;
  },
  true,
);
window.addEventListener('hashchange', () => {
  closeModal(false);
  linkedEvent = '';
  query = '';
  filter = 'Tout';
  tripDate = '';
  filteredTripDate = '';
  filteredTrips = [];
  render();
  window.scrollTo({ top: 0, behavior: 'instant' });
  $('#main').focus({ preventScroll: true });
  if (authConfig()) refreshData(true, false);
});
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installPrompt = e;
});
function hasActiveInput() {
  return (
    !!document.querySelector('dialog[open]') ||
    ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) ||
    (route() === 'messages' && !!$('#messages-app'))
  );
}
window.addEventListener('online', () => {
  if (!authConfig()) initializeResidentSession();
  else refreshData(!hasActiveInput(), false);
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    if (removeExpiredPosts() && !hasActiveInput()) render();
    refreshData(!hasActiveInput(), false);
  }
});
window.addEventListener('offline', () => {
  // Do not tear down a map or a GPS watch when mobile reception drops.
  if (route() === 'balades') return;
  if (hasActiveInput())
    toast('Hors connexion. Votre saisie reste ouverte ; reconnectez-vous pour l’envoyer.');
  else render();
});
window.addEventListener('storage', (event) => {
  if (event.key !== 'premeyzel-account-v1' && event.key !== null) return;
  const id = user?.id || profilePreview()?.id;
  if (id && !profileSessionMatches(id)) {
    clearSessionUI();
    render();
  }
});
let authSubject;
function handleAuthChange(event, subject) {
  const changed =
    event === 'SIGNED_OUT' ||
    (event === 'SIGNED_IN' &&
      authSubject !== subject &&
      (user?.id || profilePreview()?.id) !== 'supabase:' + subject);
  authSubject = subject;
  if (changed) {
    clearSessionUI();
    render();
  }
  if (event === 'SIGNED_OUT') disconnectPush(true).catch(() => {});
  // Supabase can repeat SIGNED_IN on focus. Token refresh must not destroy a
  // resident's open GPX/photo form or replace the message they are composing.
  if (event === 'TOKEN_REFRESHED' || (event === 'SIGNED_IN' && !changed)) return;
  refreshData();
}
let initializingSession = null;
function initializeResidentSession() {
  if (initializingSession) return initializingSession;
  initializingSession = (async () => {
    try {
      await initializeAuth(handleAuthChange);
      await refreshData(!hasActiveInput());
    } catch (error) {
      loading = false;
      authError = error.message;
      loadError = error.message;
      const pending = $('#pending-profile [role="status"]');
      if (pending) {
        pending.textContent = error.message;
        $('#pending-profile button').hidden = false;
      }
      if (!hasActiveInput()) render();
    } finally {
      initializingSession = null;
    }
  })();
  return initializingSession;
}
render();
// Public saved trails work without an auth/config request or a valid token.
// Authentication resumes normally when connectivity returns.
if (navigator.onLine) await initializeResidentSession();
else loading = false;
setInterval(() => {
  if (removeExpiredPosts() && !hasActiveInput()) render();
  if (
    !document.querySelector('#email-auth-form') &&
    !document.hidden &&
    navigator.onLine &&
    !document.querySelector('dialog[open]') &&
    !['balades', 'messages'].includes(route()) &&
    !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)
  )
    refreshData();
}, 30000);
