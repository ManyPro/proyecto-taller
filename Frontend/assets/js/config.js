// Frontend/assets/js/config.js
// Config universal del FRONTEND para elegir el backend sin CORS ni mixed content
(function(){
  const host = (typeof window !== 'undefined' ? window.location.hostname : '');
  const isLocal = host === 'localhost' || host === '127.0.0.1';

  let stored = '';
  try {
    const usp = new URLSearchParams(window.location.search);
    const qApi = usp.get('api');
    if (qApi) {
      const normalized = qApi.trim();
      if (window.location.protocol === 'https:' && normalized.startsWith('http:')) {
        console.warn('Ignoring backend_url override with http:// on https origin');
        localStorage.removeItem('backend_url');
      } else {
        localStorage.setItem('backend_url', normalized);
      }
    }
    stored = localStorage.getItem('backend_url') || '';
    if (stored && window.location.protocol === 'https:' && stored.startsWith('http:')) {
      console.warn('Removing stored backend_url http:// override to avoid mixed content');
      localStorage.removeItem('backend_url');
      stored = '';
    }
  } catch {}

  let backend = '';
  if (isLocal) backend = 'http://localhost:4000';
  if (stored) backend = stored;

  // Configuración automática por entorno
  if (!stored) {
    // Localhost desarrollo
    if (isLocal) {
      backend = 'http://localhost:4001'; // Puerto de desarrollo
    }
    // Netlify (mantener compatibilidad)
    else if (host.includes('.netlify.app')) {
      backend = ''; // Usa proxy /api/*
    }
    // Otros dominios (producción)
    else {
      backend = ''; // Usa mismo origen
    }
  }

  window.BACKEND_URL = backend;
  window.API_BASE = backend;

  window.CLOUDINARY_CLOUD_NAME = window.CLOUDINARY_CLOUD_NAME || "dzj1yqcdf";
  window.CLOUDINARY_UPLOAD_PRESET = window.CLOUDINARY_UPLOAD_PRESET || "inventory_unsigned";
  
  
  window.PLATE_RECOGNIZER_API_KEY = window.PLATE_RECOGNIZER_API_KEY || 'cd13b6b2c23e9dc10d7f0d33869c6dde31a1aeaa';
  window.USE_PLATE_RECOGNIZER = window.USE_PLATE_RECOGNIZER !== undefined ? window.USE_PLATE_RECOGNIZER : true;
  
  // Cache busting: Actualizar este número cuando se desplieguen cambios
  // Formato: YYYYMMDDHHMM (año, mes, día, hora, minuto)
  // Ejemplo: 202501141430 = 14 de enero de 2025, 14:30
  window.APP_VERSION = window.APP_VERSION || '20261226a';

  // Si hay una versión nueva publicada, recargar para no quedarse con archivos viejos en el celular.
  const versionKey = 'taller.appVersion';
  const reloadIfStale = () => {
    fetch('/version.json?_=' + Date.now(), { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const remote = String(data?.version || '').trim();
        if (!remote) return;
        const local = localStorage.getItem(versionKey) || '';
        const loaded = String(window.APP_VERSION || '').trim();
        const stale = (local && local !== remote) || (loaded && loaded !== remote);
        if (stale) {
          const reloadKey = 'taller.appVersionReload';
          if (sessionStorage.getItem(reloadKey) === remote) {
            localStorage.setItem(versionKey, remote);
            return;
          }
          sessionStorage.setItem(reloadKey, remote);
          localStorage.setItem(versionKey, remote);
          const url = new URL(window.location.href);
          url.searchParams.set('v', remote);
          window.location.replace(url.toString());
          return;
        }
        localStorage.setItem(versionKey, remote);
      })
      .catch(() => {});
  };
  try {
    reloadIfStale();
    window.addEventListener('pageshow', (event) => {
      if (event.persisted) reloadIfStale();
    });
  } catch {}
  
  // Función helper para agregar versión a URLs de assets
  window.assetUrl = function(path) {
    const separator = path.includes('?') ? '&' : '?';
    return path + separator + 'v=' + window.APP_VERSION;
  };
})();
