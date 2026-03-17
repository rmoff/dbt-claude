// ── Hash-based router ──

let _routes = [];
let _currentRoute = null;
let _onNavigate = null;

/** Register route patterns */
export function registerRoutes(routes) {
  _routes = routes;
}

/** Set navigation callback */
export function onNavigate(fn) {
  _onNavigate = fn;
}

/** Parse the current hash into { route, params, query } */
export function parseHash() {
  const hash = window.location.hash || '#/';
  const [pathPart, queryPart] = hash.slice(1).split('?');
  const path = pathPart || '/';

  // Parse query params
  const query = {};
  if (queryPart) {
    for (const pair of queryPart.split('&')) {
      const [k, v] = pair.split('=');
      if (k) query[decodeURIComponent(k)] = v ? decodeURIComponent(v) : '';
    }
  }

  // Match against registered routes
  for (const route of _routes) {
    const match = matchRoute(route.pattern, path);
    if (match) {
      return { route: route.name, params: match, query };
    }
  }

  return { route: 'compare', params: {}, query };
}

/** Match a path against a pattern like /run/:id */
function matchRoute(pattern, path) {
  const patternParts = pattern.split('/').filter(Boolean);
  const pathParts = path.split('/').filter(Boolean);

  if (patternParts.length !== pathParts.length) return null;

  const params = {};
  for (let i = 0; i < patternParts.length; i++) {
    if (patternParts[i].startsWith(':')) {
      params[patternParts[i].slice(1)] = decodeURIComponent(pathParts[i]);
    } else if (patternParts[i] !== pathParts[i]) {
      return null;
    }
  }
  return params;
}

/** Navigate to a new hash route */
export function navigate(path, query = {}) {
  const queryStr = Object.entries(query)
    .filter(([_, v]) => v != null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
  const hash = '#' + path + (queryStr ? '?' + queryStr : '');
  window.location.hash = hash;
}

/** Initialize the router — listens for hashchange */
export function initRouter() {
  const handleChange = () => {
    const parsed = parseHash();
    _currentRoute = parsed;
    if (_onNavigate) _onNavigate(parsed);
  };

  window.addEventListener('hashchange', handleChange);

  // Handle initial route
  handleChange();
}

/** Get current route info */
export function getCurrentRoute() {
  return _currentRoute || parseHash();
}
