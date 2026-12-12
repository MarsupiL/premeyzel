import { loadingPlaceholder } from './loading-ui.js';
let modulePromise = null,
  leafletPromise = null,
  trails = null,
  generation = 0,
  compose = false;

function loadLeaflet() {
  if (!leafletPromise)
    leafletPromise = Promise.all([
      loadAsset('link', './vendor/leaflet/leaflet.css'),
      loadAsset('script', './vendor/leaflet/leaflet.js'),
    ]).catch((error) => {
      leafletPromise = null;
      throw error;
    });
  return leafletPromise;
}
function loadAsset(tag, url) {
  return new Promise((resolve, reject) => {
    const node = document.createElement(tag);
    if (tag === 'link') {
      node.rel = 'stylesheet';
      node.href = url;
    } else node.src = url;
    const timer = setTimeout(fail, 15000);
    function fail() {
      clearTimeout(timer);
      node.remove();
      reject(new Error('Le chargement de la carte a échoué.'));
    }
    node.onload = () => {
      clearTimeout(timer);
      resolve();
    };
    node.onerror = fail;
    document.head.append(node);
  });
}
async function load() {
  modulePromise ||= import('./trails-ui.js').catch((error) => {
    modulePromise = null;
    throw error;
  });
  const [module] = await Promise.all([modulePromise, loadLeaflet()]);
  trails = module;
  return module;
}
export async function mountTrails(element, options) {
  const serial = ++generation;
  element.innerHTML = loadingPlaceholder('Chargement de la carte et des parcours…');
  try {
    const module = await load();
    if (serial !== generation || !element.isConnected) return;
    if (compose) {
      compose = false;
      module.requestTrailCompose();
    }
    await module.mountTrails(element, options);
  } catch {
    if (serial !== generation || !element.isConnected) return;
    element.innerHTML =
      '<p class="notice warning" role="alert">La carte n’a pas pu être chargée. Vérifiez votre connexion.</p><button class="btn secondary" type="button">Réessayer</button>';
    element.querySelector('button').onclick = () => mountTrails(element, options);
  }
}
export function unmountTrails() {
  generation++;
  trails?.unmountTrails();
}
export function requestTrailCompose() {
  if (trails) trails.requestTrailCompose();
  else compose = true;
}
